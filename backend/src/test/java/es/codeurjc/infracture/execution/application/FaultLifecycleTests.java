package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultKind;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.FaultTargetKind;
import es.codeurjc.infracture.execution.domain.LoadSummary;
import es.codeurjc.infracture.execution.domain.Outcome;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.domain.StopCause;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import es.codeurjc.infracture.security.MutableClock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

class FaultLifecycleTests {

    private static final UUID API = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
    private static final UUID DB = UUID.fromString("7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a");
    private static final Instant T0 = Instant.parse("2026-12-01T10:00:00Z");
    private static final Duration RECOVERY = Duration.ofSeconds(60);

    private final ExecutionRepository executions = mock(ExecutionRepository.class);
    private final InMemoryFaults faultStore = new InMemoryFaults();
    private final InMemoryExecutionEvents events = new InMemoryExecutionEvents();
    private final ExecutionJournal journal = new ExecutionJournal(events.repository, executions,
            new LogRedactor(new ExecutionCredentials(), "", ""));
    private final FakeFaultEngine engine = new FakeFaultEngine();
    private final ServiceProbe probe = mock(ServiceProbe.class);
    private final ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
    private final PlanCompiler planCompiler = new PlanCompiler(List.of(
            new HttpServiceDriver("infracture/demo-app:0.1.0"),
            new PostgresqlDriver("postgres:18")), "local", "infracture/load-generator:0.1.0");
    private final MutableClock clock = new MutableClock(T0);
    private final PlatformTransactionManager tx = mock(PlatformTransactionManager.class);
    private Execution execution;
    private ExecutionReconciler reconciler;

    @BeforeEach
    void setUp() {
        reserve(null);
        reconciler = newReconciler(RECOVERY);
    }

    private ExecutionReconciler newReconciler(Duration recoveryWindow) {
        FaultReconciler faultReconciler = new FaultReconciler(executions, faultStore.repository, engine, journal,
                recoveryWindow, clock, tx);
        return new ExecutionReconciler(executions, faultStore.repository, engine, journal, probe, faultReconciler,
                new ExecutionHealthEvaluator(), eventPublisher, Duration.ofMinutes(30), Duration.ZERO,
                Duration.ofSeconds(2), Duration.ofMinutes(5), recoveryWindow, clock, tx);
    }

    private void reserve(Workload load) {
        ComponentTemplate http = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 0)));
        ComponentTemplate pg = new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL,
                true, new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 0)));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(API, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 0))),
                new ComponentDraft(DB, "postgresql", "orders-db", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 0)))),
                List.of(new Connection(API, "database", DB)),
                load,
                Map.of("http-service", http, "postgresql", pg));
        execution = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1, ComponentType.POSTGRESQL, 1),
                load == null ? null : 1);
        ReflectionTestUtils.setField(execution, "id", 12L);
        ReflectionTestUtils.setField(execution, "createdAt", clock.instant());
        execution.attachPlan(planCompiler.compile(execution));
        when(executions.findForUpdateByReleasedAtIsNull())
                .thenAnswer(invocation -> execution.isActive() ? Optional.of(execution) : Optional.empty());
        when(executions.findForUpdateById(12L)).thenReturn(Optional.of(execution));
        when(executions.existsByIdAndStopCauseIsNotNull(12L))
                .thenAnswer(invocation -> execution.getStopCause() != null);
    }

    private FaultAction queueStop(UUID key) {
        FaultAction fault = faultStore.save(FaultAction.request(
                12L, FaultTargetKind.COMPONENT, key.toString(), FaultKind.STOP, 1L, clock.instant()));
        journal.recordFault(12L, fault, clock.instant());
        return fault;
    }

    @Test
    void toleratesDownComponentWhileFaultIsActiveAndKeepsRecoveryWindowOpenAcrossStartingAndUnhealthy() {
        reconciler.reconcile(); // RESERVED -> RUNNING
        assertThat(execution.getPhase()).isEqualTo(Phase.RUNNING);

        FaultAction fault = queueStop(DB);
        reconciler.reconcile(); // applies STOP, observes DB EXITED

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ACTIVE);
        assertThat(execution.getPhase()).isEqualTo(Phase.RUNNING);
        assertThat(execution.getStopCause()).isNull();

        // Even if another component drops while the fault is active, the run stays alive.
        engine.statuses.put(API, ComponentStatus.UNHEALTHY);
        reconciler.reconcile();
        assertThat(execution.getStopCause()).isNull();

        // End the fault: DB transitions EXITED -> STARTING -> UNHEALTHY -> HEALTHY inside 60s.
        fault.requestEnd();
        clock.advance(Duration.ofSeconds(10));
        engine.statuses.put(API, ComponentStatus.HEALTHY);
        reconciler.reconcile(); // startComponent sets DB to STARTING, opens 60s recovery window

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(execution.getRecoveryDeadlineAt()).isEqualTo(clock.instant().plus(RECOVERY));
        assertThat(execution.getStopCause()).isNull();

        // STARTING must NOT close the recovery window early.
        clock.advance(Duration.ofSeconds(10));
        engine.statuses.put(DB, ComponentStatus.UNHEALTHY);
        reconciler.reconcile();
        assertThat(execution.getStopCause()).isNull();
        assertThat(execution.getRecoveryDeadlineAt()).isNotNull();

        // Becoming HEALTHY closes the recovery window immediately.
        clock.advance(Duration.ofSeconds(5));
        engine.statuses.put(DB, ComponentStatus.HEALTHY);
        reconciler.reconcile();
        assertThat(execution.getStopCause()).isNull();
        assertThat(execution.getRecoveryDeadlineAt()).isNull();

        // Once recovered, an unexpected crash at 30s fails immediately (no leftover grace window).
        clock.advance(Duration.ofSeconds(15));
        engine.statuses.put(DB, ComponentStatus.EXITED);
        reconciler.reconcile();
        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(execution.getFailureReason()).isEqualTo("orders-db stopped");
    }

    @Test
    void failsWithComponentNameAndConfiguredSecondsWhenRecoveryExpiresPreferringExitedOverStarting() {
        reconciler = newReconciler(Duration.ofSeconds(15));
        reconciler.reconcile();

        FaultAction fault = queueStop(DB);
        reconciler.reconcile();
        fault.requestEnd();
        engine.startTargetStatus = ComponentStatus.EXITED;
        reconciler.reconcile();

        // API is STARTING, DB is EXITED; DB should be named when the 15s window expires.
        engine.statuses.put(API, ComponentStatus.STARTING);
        engine.statuses.put(DB, ComponentStatus.EXITED);
        clock.advance(Duration.ofSeconds(14));
        reconciler.reconcile();
        assertThat(execution.getStopCause()).isNull();

        clock.advance(Duration.ofSeconds(1));
        reconciler.reconcile();
        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(execution.getFailureReason()).isEqualTo("orders-db did not recover within 15 seconds");
    }

    @Test
    void doesNotExpireRecoveryWindowFalselyWhenClockAdvancesDuringSlowStatusCall() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        reconciler.reconcile();
        fault.requestEnd();
        reconciler.reconcile();

        // 59s elapsed before status(), then status() itself takes 5s -> observedAt is still before deadline.
        clock.advance(Duration.ofSeconds(59));
        engine.duringStatus = () -> clock.advance(Duration.ofSeconds(5));
        reconciler.reconcile();

        assertThat(execution.getStopCause()).isNull();
        assertThat(execution.getPhase()).isEqualTo(Phase.RUNNING);
    }

    @Test
    void preservesOriginalRecoveryWindowWhenNewPendingFaultFailsToApply() {
        reconciler.reconcile();
        FaultAction first = queueStop(DB);
        reconciler.reconcile();
        first.requestEnd();
        reconciler.reconcile();
        Instant originalDeadline = execution.getRecoveryDeadlineAt();
        assertThat(originalDeadline).isNotNull();

        // Request a second fault whose Docker kill fails while DB is still STARTING.
        clock.advance(Duration.ofSeconds(10));
        FaultAction second = queueStop(API);
        engine.stopFailure = new RuntimeEngineException("daemon busy");
        reconciler.reconcile();

        assertThat(second.getStatus()).isEqualTo(FaultStatus.FAILED);
        assertThat(second.getStartedAt()).isNull();
        assertThat(execution.getRecoveryDeadlineAt()).isEqualTo(originalDeadline);
    }

    @Test
    void opensRecoveryWindowOnlyWhenLastAppliedFaultEnds() {
        reconciler.reconcile();
        FaultAction dbFault = queueStop(DB);
        FaultAction apiFault = queueStop(API);
        reconciler.reconcile();
        assertThat(dbFault.getStatus()).isEqualTo(FaultStatus.ACTIVE);
        assertThat(apiFault.getStatus()).isEqualTo(FaultStatus.ACTIVE);

        // Ending only the first fault keeps recovery window closed while the second stays ACTIVE.
        dbFault.requestEnd();
        reconciler.reconcile();
        assertThat(dbFault.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(execution.getRecoveryDeadlineAt()).isNull();

        // Ending the second fault opens the 60s window.
        apiFault.requestEnd();
        reconciler.reconcile();
        assertThat(apiFault.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(execution.getRecoveryDeadlineAt()).isNotNull();
    }

    @Test
    void missingContainerOnKillErrorMarksFaultFailedNeverActive() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        engine.stopFailure = new RuntimeEngineException("Container not found");
        engine.statuses.remove(DB);

        reconciler.reconcile();

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.FAILED);
        assertThat(fault.getStartedAt()).isNull();
        assertThat(fault.getFailureReason()).contains("Container not found");
    }

    @Test
    void failedRevertMarksFaultFailedAndOpensRecoveryWindow() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        reconciler.reconcile();

        fault.requestEnd();
        engine.startFailure = new RuntimeEngineException("docker start failed");
        reconciler.reconcile();

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.FAILED);
        assertThat(fault.getStartedAt()).isNotNull();
        assertThat(fault.getFailureReason()).contains("docker start failed");
        assertThat(execution.getRecoveryDeadlineAt()).isNotNull();
        assertThat(execution.getStopCause()).isNull();
    }

    @Test
    void stopArrivingDuringKillOrStartEndsCompletedWithNoOpenFaults() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        engine.duringStopComponent = () -> execution.requestStop();

        reconciler.reconcile();
        reconciler.reconcile(); // STOPPING -> RELEASED

        assertThat(execution.getPhase()).isEqualTo(Phase.RELEASED);
        assertThat(execution.getOutcome()).isEqualTo(Outcome.COMPLETED);
        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(execution.getRecoveryDeadlineAt()).isNull();
    }

    @Test
    void stopArrivingDuringStatusWithUnexpectedNodeDownOrFailedLoadStillEndsFailedPerAdr0026() {
        // Node crash while Stop commits during status().
        reconciler.reconcile();
        engine.statuses.put(DB, ComponentStatus.EXITED);
        engine.duringStatus = () -> execution.requestStop();

        reconciler.reconcile();
        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        reconciler.reconcile();
        assertThat(execution.getOutcome()).isEqualTo(Outcome.FAILED);

        // Failed k6 exit while Stop commits during status().
        Workload load = new Workload(API, "CONSTANT_HTTP",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30), 1);
        reserve(load);
        engine.statuses.put(API, ComponentStatus.HEALTHY);
        engine.statuses.put(DB, ComponentStatus.HEALTHY);
        engine.loadStatus = ComponentStatus.HEALTHY;
        engine.duringStatus = () -> {};
        reconciler = newReconciler(RECOVERY);
        reconciler.reconcile();

        engine.loadStatus = ComponentStatus.EXITED;
        engine.loadReport = new LoadReport(99, null);
        engine.duringStatus = () -> execution.requestStop();
        reconciler.reconcile();

        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(execution.getFailureReason()).contains("exit code 99");
    }

    @Test
    void collectsCompletedLoadSummaryEvenWhileFaultIsActive() {
        Workload load = new Workload(API, "CONSTANT_HTTP",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30), 1);
        reserve(load);
        engine.loadStatus = ComponentStatus.HEALTHY;
        reconciler = newReconciler(RECOVERY);
        reconciler.reconcile();

        FaultAction fault = queueStop(DB);
        engine.loadStatus = ComponentStatus.EXITED;
        engine.loadReport = new LoadReport(0, new LoadSummary(50L, 12L, 0L, 10.0, 20.0, null));
        reconciler.reconcile();

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ACTIVE);
        assertThat(execution.getStopCause()).isNull();
        assertThat(execution.getWorkload().hasSummary()).isTrue();
        assertThat(execution.getWorkload().getSummary().failedRequests()).isEqualTo(12L);
    }

    @Test
    void killTimeoutAfterContainerExitedConfirmsActiveFault() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        engine.stopFailure = new RuntimeEngineException("docker compose kill did not finish within 20 seconds");
        engine.statuses.put(DB, ComponentStatus.EXITED);

        reconciler.reconcile();

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ACTIVE);
        assertThat(fault.getStartedAt()).isNotNull();
        assertThat(execution.getStopCause()).isNull();
    }

    @Test
    void dockerFailureDuringStatusReReadMarksFaultFailedAndFailsExecution() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        engine.stopFailure = new RuntimeEngineException("docker compose kill failed");
        engine.componentStatusFailure = new RuntimeEngineException("docker daemon unreachable");

        reconciler.reconcile();

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.FAILED);
        assertThat(fault.getFailureReason()).contains("docker compose kill failed");
        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(execution.getFailureReason()).contains("docker daemon unreachable");
    }

    @Test
    void closesPendingFaultWithoutStartedAtOnStopAndClosesActiveFaultsOnTimeLimitAndRestart() {
        // Stop while fault is still PENDING closes it with startedAt == null and finishes COMPLETED.
        reconciler.reconcile();
        FaultAction pending = queueStop(DB);
        execution.requestStop();
        reconciler.reconcile();
        assertThat(pending.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(pending.getStartedAt()).isNull();
        assertThat(execution.getOutcome()).isEqualTo(Outcome.COMPLETED);

        // TIME_LIMIT closes an ACTIVE fault as ENDED and finishes COMPLETED.
        reserve(null);
        engine.statuses.put(API, ComponentStatus.HEALTHY);
        engine.statuses.put(DB, ComponentStatus.HEALTHY);
        faultStore.stored.clear();
        reconciler = newReconciler(RECOVERY);
        reconciler.reconcile();
        FaultAction active = queueStop(DB);
        reconciler.reconcile();
        assertThat(active.getStatus()).isEqualTo(FaultStatus.ACTIVE);
        clock.advance(Duration.ofMinutes(30));
        reconciler.reconcile();
        assertThat(active.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(active.getStartedAt()).isNotNull();
        assertThat(execution.getStopCause()).isEqualTo(StopCause.TIME_LIMIT);
        assertThat(execution.getOutcome()).isEqualTo(Outcome.COMPLETED);

        // Backend restart (INTERRUPTION) closes both ACTIVE and PENDING faults and finishes INTERRUPTED.
        reserve(null);
        engine.statuses.put(API, ComponentStatus.HEALTHY);
        engine.statuses.put(DB, ComponentStatus.HEALTHY);
        faultStore.stored.clear();
        reconciler = newReconciler(RECOVERY);
        reconciler.reconcile();
        FaultAction activeBeforeRestart = queueStop(DB);
        reconciler.reconcile();
        FaultAction pendingBeforeRestart = queueStop(API);
        clock.advance(Duration.ofSeconds(10));
        ExecutionReconciler restarted = newReconciler(RECOVERY);
        restarted.reconcile();
        assertThat(activeBeforeRestart.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(activeBeforeRestart.getStartedAt()).isNotNull();
        assertThat(pendingBeforeRestart.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(pendingBeforeRestart.getStartedAt()).isNull();
        assertThat(execution.getStopCause()).isEqualTo(StopCause.INTERRUPTION);
        assertThat(execution.getOutcome()).isEqualTo(Outcome.INTERRUPTED);
    }

    @Test
    void failsImmediatelyWhenConnectionProxyDiesDuringAnActiveFault() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        reconciler.reconcile();
        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ACTIVE);

        engine.proxyStatus = ComponentStatus.EXITED;
        reconciler.reconcile();

        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(execution.getFailureReason()).isEqualTo("The connection proxy stopped");
    }

    @Test
    void failsImmediatelyWhenConnectionProxyBecomesUnhealthyDuringARecoveryWindow() {
        reconciler.reconcile();
        FaultAction fault = queueStop(DB);
        reconciler.reconcile();
        fault.requestEnd();
        reconciler.reconcile();
        assertThat(execution.getRecoveryDeadlineAt()).isNotNull();

        engine.proxyStatus = ComponentStatus.UNHEALTHY;
        reconciler.reconcile();

        assertThat(execution.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(execution.getFailureReason()).isEqualTo("The connection proxy is unhealthy");
    }

    private static final class InMemoryFaults {

        private final AtomicLong ids = new AtomicLong();
        private final List<FaultAction> stored = new ArrayList<>();
        final FaultActionRepository repository = mock(FaultActionRepository.class);

        InMemoryFaults() {
            when(repository.saveAndFlush(any(FaultAction.class)))
                    .thenAnswer(invocation -> save(invocation.getArgument(0)));
            when(repository.findByIdAndExecutionId(any(), any())).thenAnswer(invocation -> {
                Long id = invocation.getArgument(0);
                Long execId = invocation.getArgument(1);
                return stored.stream().filter(f -> id.equals(f.getId()) && execId.equals(f.getExecutionId()))
                        .findFirst();
            });
            when(repository.findByExecutionIdAndStatusInOrderByIdAsc(any(), any())).thenAnswer(invocation -> {
                Long execId = invocation.getArgument(0);
                Collection<FaultStatus> statuses = invocation.getArgument(1);
                return stored.stream()
                        .filter(f -> execId.equals(f.getExecutionId()) && statuses.contains(f.getStatus()))
                        .sorted(Comparator.comparing(FaultAction::getId))
                        .toList();
            });
            when(repository.existsByExecutionIdAndStatusIn(any(), any())).thenAnswer(invocation -> {
                Long execId = invocation.getArgument(0);
                Collection<FaultStatus> statuses = invocation.getArgument(1);
                return stored.stream()
                        .anyMatch(f -> execId.equals(f.getExecutionId()) && statuses.contains(f.getStatus()));
            });
        }

        FaultAction save(FaultAction fault) {
            if (fault.getId() == null) {
                ReflectionTestUtils.setField(fault, "id", ids.incrementAndGet());
                stored.add(fault);
            }
            return fault;
        }
    }

    private static final class FakeFaultEngine implements RuntimeEngine {

        final Map<UUID, ComponentStatus> statuses = new LinkedHashMap<>(Map.of(
                API, ComponentStatus.HEALTHY,
                DB, ComponentStatus.HEALTHY));
        ComponentStatus loadStatus;
        ComponentStatus proxyStatus = ComponentStatus.HEALTHY;
        LoadReport loadReport = new LoadReport(0, new LoadSummary(10L, 0L, 0L, 5.0, 9.0, null));
        ComponentStatus startTargetStatus = ComponentStatus.STARTING;
        RuntimeEngineException stopFailure;
        RuntimeEngineException startFailure;
        RuntimeEngineException componentStatusFailure;
        Runnable duringStopComponent = () -> {};
        Runnable duringStatus = () -> {};

        @Override
        public void up(ExecutionPlan plan, BooleanSupplier cancelled) {
        }

        @Override
        public void startLoad(ExecutionPlan plan, BooleanSupplier cancelled) {
        }

        @Override
        public LoadReport stopLoad(ExecutionPlan plan) {
            return loadReport;
        }

        @Override
        public RuntimeStatus status(ExecutionPlan plan) {
            duringStatus.run();
            return new RuntimeStatus(Map.copyOf(statuses), loadStatus, plan.proxy() == null ? null : proxyStatus);
        }

        @Override
        public void stopComponent(ExecutionPlan plan, UUID componentKey) {
            duringStopComponent.run();
            if (stopFailure != null) {
                throw stopFailure;
            }
            statuses.put(componentKey, ComponentStatus.EXITED);
        }

        @Override
        public void startComponent(ExecutionPlan plan, UUID componentKey) {
            if (startFailure != null) {
                throw startFailure;
            }
            statuses.put(componentKey, startTargetStatus);
        }

        @Override
        public ComponentStatus componentStatus(ExecutionPlan plan, UUID componentKey) {
            if (componentStatusFailure != null) {
                throw componentStatusFailure;
            }
            return statuses.get(componentKey);
        }

        @Override
        public List<LogLine> logs(ExecutionPlan plan, Instant since) {
            return List.of();
        }

        @Override
        public Map<UUID, ResourceUsage> usage(ExecutionPlan plan) {
            return Map.of();
        }

        @Override
        public void down(ExecutionPlan plan) {
        }
    }
}
