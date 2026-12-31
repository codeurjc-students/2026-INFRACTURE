package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.application.ExecutionHealthEvaluator.Action;
import es.codeurjc.infracture.execution.application.ExecutionHealthEvaluator.Evaluation;
import es.codeurjc.infracture.execution.application.FaultReconciler.PendingWork;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutedWorkload;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.shared.DeletionWorkEvent;
import es.codeurjc.infracture.shared.ReviewLoop;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

// Advances the active execution one Docker step at a time outside database transactions.
@Component
public class ExecutionReconciler {

    private final ExecutionRepository repository;
    private final FaultActionRepository faults;
    private final RuntimeEngine engine;
    private final ExecutionJournal journal;
    private final ServiceProbe probe;
    private final FaultReconciler faultReconciler;
    private final ExecutionHealthEvaluator healthEvaluator;
    private final ApplicationEventPublisher eventPublisher;
    private final Duration maxDuration;
    private final Duration cleanupPause;
    private final Duration activeInterval;
    private final Duration idleInterval;
    private final Duration recoveryWindow;
    private final Clock clock;
    private final TransactionTemplate transactions;
    private final Instant processStartedAt;
    private final Set<Long> recovered = new HashSet<>();
    // Until when the logs of each running execution were read. Only the ticks use it, one at a time.
    private final Map<Long, Instant> logsReadUntil = new HashMap<>();
    // Lets TelemetryCollector skip queries outside RUNNING.
    private volatile boolean sampling;

    public ExecutionReconciler(ExecutionRepository repository, FaultActionRepository faults, RuntimeEngine engine,
            ExecutionJournal journal, ServiceProbe probe, FaultReconciler faultReconciler,
            ExecutionHealthEvaluator healthEvaluator, ApplicationEventPublisher eventPublisher,
            @Value("${infracture.execution.max-duration:30m}") Duration maxDuration,
            @Value("${infracture.execution.cleanup-retry-pause:10s}") Duration cleanupPause,
            @Value("${infracture.execution.reconcile-interval:2s}") Duration activeInterval,
            @Value("${infracture.execution.idle-review-interval:5m}") Duration idleInterval,
            @Value("${infracture.execution.recovery-window:60s}") Duration recoveryWindow,
            Clock clock, PlatformTransactionManager transactionManager) {
        this.repository = repository;
        this.faults = faults;
        this.engine = engine;
        this.journal = journal;
        this.probe = probe;
        this.faultReconciler = faultReconciler;
        this.healthEvaluator = healthEvaluator;
        this.eventPublisher = eventPublisher;
        this.maxDuration = maxDuration;
        this.cleanupPause = cleanupPause;
        this.activeInterval = ReviewLoop.requirePositive(activeInterval, "reconcile-interval");
        this.idleInterval = ReviewLoop.requirePositive(idleInterval, "idle-review-interval");
        this.recoveryWindow = ReviewLoop.requirePositive(recoveryWindow, "recovery-window");
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
        this.processStartedAt = clock.instant();
    }

    boolean isSampling() {
        return sampling;
    }

    public Duration reconcile() {
        Step step = transactions.execute(status -> nextStep());
        Execution execution = step.execution();
        sampling = execution != null && TelemetryCollector.isSampled(execution);
        if (execution == null) {
            return step.nextWait();
        }
        // Marked once the interruption is committed, so a failed transaction finds the leftover again.
        if (isLeftover(execution)) {
            recovered.add(execution.getId());
        }
        return switch (execution.getPhase()) {
            case STARTING -> {
                start(execution);
                yield activeInterval;
            }
            case RUNNING -> {
                if (!step.faultWork().isEmpty()) {
                    boolean engineHealthy = faultReconciler.process(execution, step.faultWork(),
                            () -> isStopping(execution.getId()));
                    if (!engineHealthy) {
                        sampling = false;
                        yield activeInterval;
                    }
                    if (isStopping(execution.getId())) {
                        yield activeInterval;
                    }
                }
                watch(execution, step.connections());
                yield activeInterval;
            }
            default -> stop(execution);
        };
    }

    private record Step(Execution execution, List<Connection> connections, List<PendingWork> faultWork,
            Duration nextWait) {
    }

    // Records the next phase and returns the execution when that phase needs Docker.
    private Step nextStep() {
        Optional<Execution> active = repository.findForUpdateByReleasedAtIsNull();
        if (active.isEmpty()) {
            return new Step(null, List.of(), List.of(), idleInterval);
        }
        Execution execution = active.get();
        Instant now = clock.instant();
        ExecutionJournal.Mark before = ExecutionJournal.mark(execution);
        boolean needsDocker = advance(execution, now);
        journal.recordChanges(before, execution, now);
        if (execution.getPhase() == Phase.STOPPING && before.phase() != Phase.STOPPING) {
            closeOpenFaults(execution.getId(), now);
        }
        if (!needsDocker) {
            // Exhausted cleanups and aborted starts wait for manual Stop/Retry.
            Duration nextWait = execution.getPhase() == Phase.STOPPING && !execution.isCleanupRetryNeeded()
                    ? activeInterval
                    : idleInterval;
            return new Step(null, List.of(), List.of(), nextWait);
        }
        // The steps below run after this transaction ends, so the frozen load (and connections while watching
        // executions with a Load Balancer, so redundant backend checks work without a session) are copied now.
        execution.getWorkload();
        List<Connection> connections = execution.getPhase() == Phase.RUNNING
                && execution.getComponents().stream()
                        .anyMatch(component -> component.getType() == ComponentType.LOAD_BALANCER)
                                ? List.copyOf(execution.getConnections())
                                : List.of();
        List<PendingWork> faultWork = execution.getPhase() == Phase.RUNNING
                ? pendingFaultWork(execution.getId())
                : List.of();
        return new Step(execution, connections, faultWork, activeInterval);
    }

    private void closeOpenFaults(Long executionId, Instant now) {
        List<FaultAction> open = faults.findByExecutionIdAndStatusInOrderByIdAsc(executionId, FaultStatus.OPEN);
        for (FaultAction fault : open) {
            fault.markEnded(now);
            faults.saveAndFlush(fault);
            journal.recordFault(executionId, fault, now);
        }
    }

    private List<PendingWork> pendingFaultWork(Long executionId) {
        return faults.findByExecutionIdAndStatusInOrderByIdAsc(executionId, FaultStatus.WORK).stream()
                .map(fault -> new PendingWork(
                        fault.getId(),
                        UUID.fromString(fault.getTargetKey()),
                        fault.getStatus() == FaultStatus.REVERTING))
                .toList();
    }

    // Takes the next phase on the locked row and tells whether that phase needs Docker now.
    private boolean advance(Execution execution, Instant now) {
        // Checked here, on the locked row, so a leftover reservation never starts and no request races it.
        if (isLeftover(execution)) {
            execution.interrupt(now);
        }
        // Checked before any Docker call, so the limit holds even when Docker cannot answer.
        if (execution.isPastDeadline(now)) {
            execution.reachTimeLimit();
        }
        if (execution.getStopCause() != null && execution.getPhase() != Phase.STOPPING) {
            execution.beginStopping();
            return true;
        }
        if (execution.getPhase() == Phase.RESERVED) {
            execution.startStarting();
            return true;
        }
        // A start of this process cut short by a database error waits for Stop. One left by an earlier
        // process was interrupted above.
        if (execution.getPhase() == Phase.STARTING) {
            return false;
        }
        // A failed cleanup waits for its pause, or for the owner once the automatic attempts are spent.
        return execution.getPhase() != Phase.STOPPING || execution.isCleanupDue(now, cleanupPause);
    }

    // A Stop pressed meanwhile cancels the start; the next tick cleans up what it left.
    // The load starts only once every node is healthy, so its results can be interpreted.
    private void start(Execution execution) {
        BooleanSupplier stopping = () -> isStopping(execution.getId());
        try {
            engine.up(execution.getPlan(), stopping);
            if (execution.getWorkload() != null) {
                engine.startLoad(execution.getPlan(), stopping);
            }
        } catch (StartCancelledException _) {
            // The cause is already recorded, and a cancelled start is not a failure.
            return;
        } catch (RuntimeEngineException exception) {
            update(execution.getId(), locked -> locked.fail(exception.getMessage()));
            return;
        }
        sampling = updateAndReturn(execution.getId(), locked -> {
            locked.markRunning(clock.instant(), maxDuration);
            return TelemetryCollector.isSampled(locked);
        });
        probeEvidenceInParallel(execution);
    }

    // In parallel, so slow nodes do not add up. Targets go before their callers, whose probes also reach them and
    // could fill a low maxConcurrentRequests.
    private void probeEvidenceInParallel(Execution execution) {
        List<ExecutionPlan.Node> remaining = new ArrayList<>(execution.getPlan().nodes().stream()
                .filter(node -> node.evidence() != null)
                .toList());
        while (!remaining.isEmpty()) {
            Set<UUID> pending = new HashSet<>();
            remaining.forEach(node -> pending.add(node.key()));
            List<ExecutionPlan.Node> layer = remaining.stream()
                    .filter(node -> node.wiring().dependencies().stream().noneMatch(pending::contains))
                    .toList();
            if (layer.isEmpty()) {
                layer = List.copyOf(remaining);
            }
            probeLayer(execution, layer);
            remaining.removeAll(layer);
        }
    }

    private void probeLayer(Execution execution, List<ExecutionPlan.Node> layer) {
        List<CompletableFuture<String>> futures;
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            futures = layer.stream()
                    .map(node -> CompletableFuture.supplyAsync(() -> probe.get(node.evidence()), executor))
                    .toList();
        }
        for (int index = 0; index < layer.size(); index++) {
            String response = futures.get(index).join();
            if (response != null) {
                UUID key = layer.get(index).key();
                transactions.executeWithoutResult(status -> journal.recordResponse(execution.getId(), key,
                        response, clock.instant()));
            }
        }
    }

    // Started is not the same as working: an unexpected failure fails the execution, while active faults
    // and their recovery window keep the experiment alive.
    private void watch(Execution execution, List<Connection> connections) {
        // Captured before Docker so a slow status() never expires the recovery window falsely.
        Instant observedAt = clock.instant();
        RuntimeStatus statuses;
        try {
            statuses = engine.status(execution.getPlan());
        } catch (RuntimeEngineException exception) {
            sampling = false;
            update(execution.getId(), locked -> locked.fail(exception.getMessage()));
            return;
        }
        Map<UUID, ComponentStatus> byNode = new LinkedHashMap<>();
        for (ExecutedComponent component : execution.getComponents()) {
            ComponentStatus status = statuses.nodes().getOrDefault(component.getKey(), ComponentStatus.EXITED);
            byNode.put(component.getKey(), status);
        }
        // Record states, evaluate health and update the recovery window in one locked transaction so
        // browsers refetching on a STATE event never see a stale recovery countdown.
        boolean failedNow = transactions.execute(status -> {
            Execution locked = repository.findForUpdateById(execution.getId()).orElseThrow();
            ExecutionJournal.Mark before = ExecutionJournal.mark(locked);
            journal.recordStates(locked.getId(), byNode, observedAt);
            Evaluation evaluation = Evaluation.NONE;
            if (locked.getPhase() == Phase.RUNNING) {
                String proxyFailure = proxyFailure(locked.getPlan(), statuses.proxy());
                if (proxyFailure != null) {
                    evaluation = Evaluation.fail(proxyFailure);
                    locked.fail(proxyFailure);
                } else {
                    boolean hasAppliedFault =
                            faults.existsByExecutionIdAndStatusIn(locked.getId(), FaultStatus.APPLIED);
                    evaluation = healthEvaluator.evaluate(locked, connections, byNode, hasAppliedFault, observedAt,
                            recoveryWindow);
                    if (evaluation.action() == Action.CLOSE_RECOVERY_WINDOW) {
                        locked.clearRecoveryWindow();
                    } else if (evaluation.isFail()) {
                        locked.fail(evaluation.failureReason());
                    }
                }
            }
            journal.recordChanges(before, locked, observedAt);
            return evaluation.isFail();
        });
        if (!failedNow && statuses.load() == ComponentStatus.EXITED) {
            String loadError = collectEndedLoad(execution);
            if (loadError != null) {
                failedNow = true;
                update(execution.getId(), locked -> locked.fail(loadError));
            }
        }
        if (failedNow) {
            sampling = false;
        }
        readLogs(execution);
    }

    // The connection proxy is engine infrastructure, not a user component: its failure ends the execution
    // immediately even while a component fault or recovery window is active.
    private static String proxyFailure(ExecutionPlan plan, ComponentStatus proxyStatus) {
        if (plan.proxy() == null) {
            return null;
        }
        if (proxyStatus == null || proxyStatus == ComponentStatus.EXITED) {
            return "The connection proxy stopped";
        }
        if (proxyStatus == ComponentStatus.UNHEALTHY) {
            return "The connection proxy is unhealthy";
        }
        return null;
    }

    // Logs are evidence, not health: when Docker cannot give them, the experiment goes on without them.
    private void readLogs(Execution execution) {
        Long id = execution.getId();
        Instant since = logsReadUntil.containsKey(id) ? logsReadUntil.get(id) : journal.lastLogAt(id);
        List<LogLine> lines;
        try {
            lines = engine.logs(execution.getPlan(), since);
        } catch (RuntimeEngineException _) {
            return;
        }
        Instant readUntil = transactions.execute(status -> journal.recordLogs(execution, lines, since));
        if (readUntil != null) {
            logsReadUntil.put(id, readUntil);
        }
    }

    // k6 exits on its own when its duration ends; the experiment keeps running until Stop or the time limit.
    // Returns why the execution fails when k6 ended any other way, or null.
    private String collectEndedLoad(Execution execution) {
        ExecutedWorkload load = execution.getWorkload();
        if (load == null || load.hasSummary()) {
            return null;
        }
        LoadReport report;
        try {
            report = engine.stopLoad(execution.getPlan());
        } catch (RuntimeEngineException exception) {
            return exception.getMessage();
        }
        recordLoad(execution, report);
        return report.completed() ? null : "The load stopped with exit code " + report.exitCode();
    }

    // A failed cleanup leaves the execution in STOPPING, so Run stays blocked until a later attempt
    // succeeds. It is recorded apart from the cause, so it does not change how the execution ended.
    // The load stops first, so it generates no more work, and its summary is kept before the rest goes.
    private Duration stop(Execution execution) {
        ExecutedWorkload load = execution.getWorkload();
        if (load != null && !load.hasSummary()) {
            try {
                recordLoad(execution, engine.stopLoad(execution.getPlan()));
            } catch (RuntimeEngineException _) {
                // The cleanup goes on; the summary stays missing rather than invented.
            }
        }
        try {
            engine.down(execution.getPlan());
        } catch (RuntimeEngineException exception) {
            boolean exhausted = updateAndReturn(execution.getId(), locked -> {
                locked.recordCleanupFailure(exception.getMessage(), clock.instant());
                return locked.isCleanupRetryNeeded();
            });
            return exhausted ? idleInterval : activeInterval;
        }
        update(execution.getId(), locked -> {
            locked.release();
            eventPublisher.publishEvent(new DeletionWorkEvent());
        });
        logsReadUntil.remove(execution.getId());
        return idleInterval;
    }

    // A load that never started left no container and nothing to record.
    private void recordLoad(Execution execution, LoadReport report) {
        if (report.exitCode() != null) {
            update(execution.getId(), locked -> locked.recordLoadSummary(report.summary(), report.completed()));
        }
    }

    // Asked every second while a start waits. If the database cannot answer, the start goes on and the
    // next answer decides.
    private boolean isStopping(Long id) {
        try {
            return repository.existsByIdAndStopCauseIsNotNull(id);
        } catch (DataAccessException _) {
            return false;
        }
    }

    private boolean isLeftover(Execution execution) {
        return execution.getCreatedAt().isBefore(processStartedAt) && !recovered.contains(execution.getId());
    }

    // Each change is recorded as events in its own transaction.
    private void update(Long id, Consumer<Execution> change) {
        updateAndReturn(id, locked -> {
            change.accept(locked);
            return null;
        });
    }

    private <T> T updateAndReturn(Long id, Function<Execution, T> change) {
        return transactions.execute(status -> {
            Execution locked = repository.findForUpdateById(id).orElseThrow();
            ExecutionJournal.Mark before = ExecutionJournal.mark(locked);
            T result = change.apply(locked);
            journal.recordChanges(before, locked, clock.instant());
            return result;
        });
    }
}
