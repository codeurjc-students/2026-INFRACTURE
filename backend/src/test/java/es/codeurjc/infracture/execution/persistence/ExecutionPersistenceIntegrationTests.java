package es.codeurjc.infracture.execution.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedWorkload;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricKind;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Storage;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Wiring;
import es.codeurjc.infracture.execution.domain.LoadSummary;
import es.codeurjc.infracture.execution.domain.MetricSample;
import es.codeurjc.infracture.execution.domain.Outcome;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.domain.StopCause;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.persistence.EntityManager;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.Session;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Limit;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class ExecutionPersistenceIntegrationTests {

    private static final Map<ComponentType, Integer> CONTRACTS = Map.of(
            ComponentType.HTTP_SERVICE, 1, ComponentType.REDIS, 1);

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private ExecutionRepository repository;

    @Autowired
    private ExecutionEventRepository events;

    @Autowired
    private MetricSampleRepository samples;

    private Scenario cache;
    private Scenario queue;
    private final UUID orders = UUID.randomUUID();
    private final UUID redis = UUID.randomUUID();

    @BeforeEach
    void createScenarios() {
        User alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        User bob = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        entityManager.persist(alice);
        entityManager.persist(bob);
        Project aliceLab = new Project(alice, "Cache lab", null);
        Project bobLab = new Project(bob, "Queue lab", null);
        entityManager.persist(aliceLab);
        entityManager.persist(bobLab);
        cache = new Scenario(aliceLab, "Cold cache", null);
        queue = new Scenario(bobLab, "Tasks", null);
        entityManager.persist(cache);
        entityManager.persist(queue);
        cache.replaceGraph(1, List.of(
                new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 50))),
                new ComponentDraft(redis, "redis", "cache", 0, 0, new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(orders, "cache", redis)), null, catalogue());
        entityManager.flush();
    }

    @Test
    void keepsASeriesInOrderWithAbsentValuesAndRemovesItWithTheExecution() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        Long node = execution.getComponents().getFirst().getId();
        Long otherNode = execution.getComponents().getLast().getId();
        Instant start = Instant.parse("2026-11-23T10:00:00Z");
        samples.saveAllAndFlush(List.of(
                new MetricSample(node, start, 25.5, 1_000L, Map.of("requests", 10.0, "errors", 0.0)),
                new MetricSample(otherNode, start, 1.0, 1L, Map.of()),
                new MetricSample(node, start.plusSeconds(5), null, null, Map.of()),
                new MetricSample(node, start.plusSeconds(10), 0.0, 0L, Map.of("requests", 20.0))));
        entityManager.clear();

        List<MetricSample> series = samples.findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                List.of(node, otherNode), 0, start, start.plusSeconds(5), Limit.of(10));

        assertThat(series).extracting(MetricSample::getExecutedComponentId, MetricSample::getSampledAt,
                MetricSample::getCpuPercent, MetricSample::getMemoryBytes, MetricSample::getCounters)
                .containsExactly(tuple(node, start, 25.5, 1_000L, Map.of("requests", 10.0, "errors", 0.0)),
                        tuple(otherNode, start, 1.0, 1L, Map.of()),
                        tuple(node, start.plusSeconds(5), null, null, Map.of()));
        assertThat(samples.findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                List.of(node, otherNode), series.getFirst().getId(), start, start.plusSeconds(10), Limit.of(1)))
                .extracting(MetricSample::getId).containsExactly(series.get(1).getId());
        assertThat(samples.findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                List.of(otherNode), 0, start, start.plusSeconds(10), Limit.of(10)))
                .extracting(MetricSample::getExecutedComponentId).containsExactly(otherNode);

        repository.deleteById(execution.getId());
        repository.flush();
        entityManager.clear();

        assertThat(samples.count()).isZero();
        assertThat(entityManager.createNativeQuery("SELECT count(*) FROM execution_counter_samples")
                .getSingleResult()).isEqualTo(0L);
    }

    @Test
    void rejectsANegativeSample() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        Long node = execution.getComponents().getFirst().getId();

        assertThatThrownBy(() -> samples.saveAndFlush(new MetricSample(node, Instant.now(), -1.0, 0L, Map.of())))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void rejectsANegativeCounter() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        Long node = execution.getComponents().getFirst().getId();

        assertThatThrownBy(() -> samples.saveAndFlush(
                new MetricSample(node, Instant.now(), 0.0, 0L, Map.of("requests", -1.0))))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void reopensTheFrozenRevisionNodesAndConnections() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        ExecutionPlan plan = new ExecutionPlan("infracture-local-exec-" + execution.getId(),
                Map.of("io.infracture.instance", "local"), List.of(new Node(orders, "c-" + orders,
                        new ExecutionPlan.Container("infracture/demo-app:0.1.0", null, null, List.of()),
                        new Wiring(Map.of("APP_MODE", "STATELESS"), Map.of(), List.of()),
                        new HttpProbe(8080, "/health", 2, 2, 15, 60),
                        URI.create("http://c-" + orders + ":8080/"),
                        new Counters(URI.create("http://c-" + orders + ":8080/metrics"),
                                Map.of("requests", MetricSeries.counter("infracture_requests_total"))),
                        new Limits(0.5, 384L << 20, 200))),
                null);
        execution.attachPlan(plan);
        repository.saveAndFlush(execution);
        entityManager.clear();

        Execution reopened = repository.findById(execution.getId()).orElseThrow();
        assertThat(reopened.getScenarioRevision()).isEqualTo(2);
        assertThat(reopened.getPhase()).isEqualTo(Phase.RESERVED);
        assertThat(reopened.getComponents()).hasSize(2);
        assertThat(reopened.getComponents().getFirst().getId()).isNotNull();
        assertThat(reopened.getComponents().getFirst().getParameters()).containsEntry("responseDelayMs", 50);
        assertThat(reopened.getConnections()).containsExactly(new Connection(orders, "cache", redis));
        assertThat(reopened.getCreatedAt()).isNotNull();
        assertThat(reopened.getPlan()).isEqualTo(plan);
        assertThat(repository.findByReleasedAtIsNull()).map(Execution::getId).contains(execution.getId());
    }

    @Test
    void reopensTheFrozenLoadOnItsExecutedTarget() {
        cache.replaceGraph(2, List.of(
                new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 50)))),
                List.of(),
                new Workload(orders, "CONSTANT_HTTP",
                        Map.of("requestsPerSecond", 10, "virtualUsers", 5, "durationSeconds", 60), 42),
                catalogue());
        entityManager.flush();
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, 1));
        entityManager.clear();

        Execution reopened = repository.findById(execution.getId()).orElseThrow();
        ExecutedWorkload load = reopened.getWorkload();
        assertThat(load.getTargetKey()).isEqualTo(orders);
        assertThat(load.getProfile()).isEqualTo("CONSTANT_HTTP");
        assertThat(load.getContractVersion()).isEqualTo(1);
        assertThat(load.getParameters()).containsEntry("requestsPerSecond", 10).hasSize(3);
        assertThat(load.getSeed()).isEqualTo(42);
        assertThat(load.hasSummary()).isFalse();
        assertThat(load.getSummary()).isNull();

        reopened.recordLoadSummary(new LoadSummary(600L, 0L, 3L, 51.5, null, null), false);
        repository.saveAndFlush(reopened);
        entityManager.clear();

        ExecutedWorkload ended = repository.findById(execution.getId()).orElseThrow().getWorkload();
        assertThat(ended.getSummaryCollectedAt()).isNotNull();
        assertThat(ended.getCompleted()).isFalse();
        assertThat(ended.getSummary()).isEqualTo(new LoadSummary(600L, 0L, 3L, 51.5, null, null));
    }

    @Test
    void reopensTheFrozenRepeatedReadLoadWithDatasetSizeAndSummary() {
        cache.replaceGraph(2, List.of(
                new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 0)))),
                List.of(),
                new Workload(orders, "REPEATED_READ",
                        Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 30, "datasetSize", 10),
                        99),
                catalogue());
        entityManager.flush();
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, 1));
        execution.recordLoadSummary(new LoadSummary(300L, 0L, 0L, 12.4, 24.1, null), true);
        repository.saveAndFlush(execution);
        entityManager.clear();

        ExecutedWorkload load = repository.findById(execution.getId()).orElseThrow().getWorkload();
        assertThat(load.getProfile()).isEqualTo("REPEATED_READ");
        assertThat(load.getContractVersion()).isEqualTo(1);
        assertThat(load.getParameters())
                .containsEntry("datasetSize", 10)
                .containsEntry("requestsPerSecond", 10)
                .hasSize(4);
        assertThat(load.getSeed()).isEqualTo(99);
        assertThat(load.getCompleted()).isTrue();
        assertThat(load.getSummary()).isEqualTo(new LoadSummary(300L, 0L, 0L, 12.4, 24.1, null));
    }

    @Test
    void reopensTheFrozenWeightedCrudLoadWithContractVersionAndOperationSummaries() {
        cache.replaceGraph(2, List.of(
                new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 0)))),
                List.of(),
                new Workload(orders, "WEIGHTED_CRUD",
                        Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 30, "datasetSize", 10,
                                "readWeight", 60, "createWeight", 20, "updateWeight", 20),
                        77),
                catalogue());
        entityManager.flush();
        Map<String, LoadSummary.OperationSummary> operations = Map.of(
                "read", new LoadSummary.OperationSummary(60L, 0L, 5.2, 11.4),
                "create", new LoadSummary.OperationSummary(20L, 1L, 9.8, 18.0),
                "update", new LoadSummary.OperationSummary(20L, 0L, 7.1, 14.5));
        LoadSummary expected = new LoadSummary(100L, 1L, 0L, 6.5, 16.0, operations);
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, 1));
        execution.recordLoadSummary(expected, true);
        repository.saveAndFlush(execution);
        entityManager.clear();

        ExecutedWorkload load = repository.findById(execution.getId()).orElseThrow().getWorkload();
        assertThat(load.getProfile()).isEqualTo("WEIGHTED_CRUD");
        assertThat(load.getContractVersion()).isEqualTo(1);
        assertThat(load.getParameters())
                .containsEntry("readWeight", 60)
                .containsEntry("createWeight", 20)
                .containsEntry("updateWeight", 20);
        assertThat(load.getSeed()).isEqualTo(77);
        assertThat(load.getSummary()).isEqualTo(expected);
    }

    @Test
    void reopensTheFrozenTaskProducerLoadWithContractVersionAndPublicationFailures() {
        cache.replaceGraph(2, List.of(
                new ComponentDraft(orders, "http-service", "tasks-api", 0, 0,
                        new ComponentConfiguration("QUEUE_PRODUCER", Map.of("responseDelayMs", 0)))),
                List.of(),
                new Workload(orders, "TASK_PRODUCER",
                        Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30), 42),
                catalogue());
        entityManager.flush();
        LoadSummary expected = new LoadSummary(150L, 4L, 1L, 11.2, 27.8, null);
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, 1));
        execution.recordLoadSummary(expected, true);
        repository.saveAndFlush(execution);
        entityManager.clear();

        ExecutedWorkload load = repository.findById(execution.getId()).orElseThrow().getWorkload();
        assertThat(load.getProfile()).isEqualTo("TASK_PRODUCER");
        assertThat(load.getContractVersion()).isEqualTo(1);
        assertThat(load.getParameters())
                .containsEntry("requestsPerSecond", 5)
                .containsEntry("virtualUsers", 2)
                .containsEntry("durationSeconds", 30)
                .hasSize(3);
        assertThat(load.getSeed()).isEqualTo(42);
        assertThat(load.getCompleted()).isTrue();
        assertThat(load.getSummary()).isEqualTo(expected);
    }

    @Test
    void rejectsAFrozenLoadOnANodeOutsideItsExecution() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));

        assertThatThrownBy(() -> entityManager.createNativeQuery("""
                INSERT INTO executed_workloads (execution_id, target_key, profile, contract_version, parameters, seed)
                VALUES (:execution, gen_random_uuid(), 'CONSTANT_HTTP', 1, '{}', 42)
                """).setParameter("execution", execution.getId()).executeUpdate())
                .hasMessageContaining("fk_executed_workloads_target");
    }

    @Test
    void allowsOnlyOneUnreleasedExecutionAcrossAllUsers() {
        repository.saveAndFlush(new Execution(cache, CONTRACTS, null));

        assertThatThrownBy(() -> repository.saveAndFlush(new Execution(queue, CONTRACTS, null)))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("ux_executions_single_active");
    }

    @Test
    void freesTheReservationOnlyWhenReleased() {
        Execution first = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        first.fail("Image infracture/demo-app:0.1.0 not found");
        first.beginStopping();
        first.release();
        repository.saveAndFlush(first);

        Execution second = repository.saveAndFlush(new Execution(queue, CONTRACTS, null));
        entityManager.clear();

        Execution released = repository.findById(first.getId()).orElseThrow();
        assertThat(released.getStopCause()).isEqualTo(StopCause.FAILURE);
        assertThat(released.getOutcome()).isEqualTo(Outcome.FAILED);
        assertThat(released.getReleasedAt()).isNotNull();
        assertThat(repository.findByReleasedAtIsNull()).map(Execution::getId).contains(second.getId());
    }

    @Test
    void keepsTheReservationWhileAFailedCleanupWaitsForItsRetry() {
        Execution stopping = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        assertThat(repository.existsByIdAndStopCauseIsNotNull(stopping.getId())).isFalse();
        stopping.requestStop();
        stopping.beginStopping();
        stopping.recordCleanupFailure("docker volume rm failed: volume is in use", Instant.now());
        repository.saveAndFlush(stopping);
        entityManager.clear();

        Execution reopened = repository.findById(stopping.getId()).orElseThrow();
        assertThat(reopened.getCleanupFailures()).isEqualTo(1);
        assertThat(reopened.getCleanupError()).isEqualTo("docker volume rm failed: volume is in use");
        assertThat(reopened.getStopCause()).isEqualTo(StopCause.STOP_REQUESTED);
        assertThat(repository.existsByIdAndStopCauseIsNotNull(stopping.getId())).isTrue();
        assertThatThrownBy(() -> repository.saveAndFlush(new Execution(queue, CONTRACTS, null)))
                .hasMessageContaining("ux_executions_single_active");
    }

    @Test
    void keepsTheDeadlineAndTheTimeLimitAsTheCause() {
        Execution limited = new Execution(cache, CONTRACTS, null);
        limited.startStarting();
        limited.markRunning(Instant.parse("2026-11-13T10:00:00Z"), Duration.ofMinutes(30));
        limited.reachTimeLimit();
        limited.beginStopping();
        repository.saveAndFlush(limited);
        entityManager.clear();

        Execution reopened = repository.findById(limited.getId()).orElseThrow();
        assertThat(reopened.getDeadlineAt()).isEqualTo(Instant.parse("2026-11-13T10:30:00Z"));
        assertThat(reopened.getStopCause()).isEqualTo(StopCause.TIME_LIMIT);
        assertThat(repository.findByReleasedAtIsNull()).map(Execution::getId).contains(limited.getId());
    }

    @Test
    void keepsTheInterruptionAndTheReservationUntilTheCleanupEnds() {
        Execution interrupted = new Execution(cache, CONTRACTS, null);
        interrupted.startStarting();
        interrupted.interrupt(Instant.parse("2026-11-13T10:05:00Z"));
        interrupted.beginStopping();
        repository.saveAndFlush(interrupted);
        entityManager.clear();

        Execution reopened = repository.findById(interrupted.getId()).orElseThrow();
        assertThat(reopened.getStopCause()).isEqualTo(StopCause.INTERRUPTION);
        assertThat(reopened.getInterruptedAt()).isEqualTo(Instant.parse("2026-11-13T10:05:00Z"));
        assertThat(reopened.getInterruptedPhase()).isEqualTo(Phase.STARTING);
        assertThat(repository.findByReleasedAtIsNull()).map(Execution::getId).contains(interrupted.getId());
    }

    @Test
    void persistsAccountDeactivationStopCauseAndInterruptedOutcomeWithoutRestartFields() {
        Execution deactivated = new Execution(cache, CONTRACTS, null);
        deactivated.startStarting();
        deactivated.markRunning(Instant.parse("2026-11-13T10:00:00Z"), Duration.ofMinutes(30));
        deactivated.stopForAccountDeactivation();
        deactivated.beginStopping();
        deactivated.release();
        repository.saveAndFlush(deactivated);
        entityManager.clear();

        Execution reopened = repository.findById(deactivated.getId()).orElseThrow();
        assertThat(reopened.getStopCause()).isEqualTo(StopCause.ACCOUNT_DEACTIVATED);
        assertThat(reopened.getOutcome()).isEqualTo(Outcome.INTERRUPTED);
        assertThat(reopened.getInterruptedAt()).isNull();
        assertThat(reopened.getInterruptedPhase()).isNull();
    }

    @Test
    void rejectsAnInterruptionWithAnotherCause() {
        Execution execution = new Execution(cache, CONTRACTS, null);
        execution.requestStop();
        repository.saveAndFlush(execution);

        assertThatThrownBy(() -> entityManager.createNativeQuery(
                "UPDATE executions SET interrupted_at = now(), interrupted_phase = 'RESERVED' WHERE id = :id")
                .setParameter("id", execution.getId()).executeUpdate())
                .hasMessageContaining("ck_executions_interruption");
    }

    @Test
    void rejectsARunningRowWithoutDeadline() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));

        assertThatThrownBy(() -> entityManager.createNativeQuery(
                "UPDATE executions SET phase = 'RUNNING' WHERE id = :id")
                .setParameter("id", execution.getId()).executeUpdate())
                .hasMessageContaining("ck_executions_running_deadline");
    }

    @Test
    void rejectsAReleasedRowWithoutOutcome() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));

        assertThatThrownBy(() -> entityManager.createNativeQuery(
                "UPDATE executions SET phase = 'RELEASED' WHERE id = :id")
                .setParameter("id", execution.getId()).executeUpdate())
                .hasMessageContaining("ck_executions_released");
    }

    @Test
    void readsEachExecutionsEventsInOrderAfterACursorAndDropsThemWithTheExecution() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        Instant at = Instant.parse("2026-11-21T10:00:00Z");
        ExecutionEvent reserved = events.save(ExecutionEvent.event(execution.getId(), null, ExecutionEvent.PHASE,
                Map.of("phase", "RESERVED"), at));
        ExecutionEvent healthy = events.save(ExecutionEvent.state(execution.getId(), orders, "HEALTHY", at));
        ExecutionEvent line = events.save(ExecutionEvent.log(execution.getId(), orders, "Started", at.plusMillis(5)));
        events.save(ExecutionEvent.log(execution.getId(), null, "k6 running", at.plusMillis(9)));
        events.flush();
        entityManager.clear();

        assertThat(events.findTop200ByExecutionIdAndIdGreaterThanOrderById(execution.getId(), reserved.getId()))
                .extracting(ExecutionEvent::getKind, event -> event.getPayload().get("line"))
                .containsExactly(tuple(ExecutionEvent.Kind.STATE, null), tuple(ExecutionEvent.Kind.LOG, "Started"),
                        tuple(ExecutionEvent.Kind.LOG, "k6 running"));
        assertThat(events.findByExecutionIdAndKindNotOrderById(execution.getId(), ExecutionEvent.Kind.LOG))
                .extracting(ExecutionEvent::getId).containsExactly(reserved.getId(), healthy.getId());
        assertThat(events.findFirstByExecutionIdAndKindOrderByAtDescIdDesc(execution.getId(), ExecutionEvent.Kind.LOG))
                .map(ExecutionEvent::getAt).contains(at.plusMillis(9));
        assertThat(events.countByExecutionIdAndComponentKeyAndKind(execution.getId(), orders, ExecutionEvent.Kind.LOG))
                .isEqualTo(1);
        assertThat(events.countByExecutionIdAndComponentKeyIsNullAndKind(execution.getId(), ExecutionEvent.Kind.LOG))
                .isEqualTo(1);
        assertThat(events.existsByIdAndExecutionId(line.getId(), execution.getId())).isTrue();
        assertThat(events.existsByIdAndExecutionId(line.getId(), execution.getId() + 1)).isFalse();

        entityManager.createNativeQuery("DELETE FROM executions WHERE id = :id")
                .setParameter("id", execution.getId()).executeUpdate();
        assertThat(events.findFirstByExecutionIdOrderByIdDesc(execution.getId())).isEmpty();
    }

    @Test
    void rejectsAnEventOfAnUnknownKind() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));

        assertThatThrownBy(() -> entityManager.createNativeQuery(
                "INSERT INTO execution_events (execution_id, kind, at, payload) VALUES (:id, 'METRIC', now(), '{}')")
                .setParameter("id", execution.getId()).executeUpdate())
                .hasMessageContaining("ck_execution_events_kind");
    }

    // History keeps whatever type ran; a type added later must not need a migration of the history tables.
    @Test
    void keepsAFrozenNodeOfATypeTheHistoryTableDidNotListWhenItWasCreated() {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));

        int inserted = entityManager.createNativeQuery("""
                INSERT INTO executed_components (execution_id, component_key, name, type, contract_version, profile,
                    parameters)
                VALUES (:id, gen_random_uuid(), 'edge', 'LOAD_BALANCER', 1, 'ROUND_ROBIN', '{}')""")
                .setParameter("id", execution.getId()).executeUpdate();

        assertThat(inserted).isEqualTo(1);
    }

    @Test
    void persistsQueueProducerAndRabbitmqSnapshotWithGaugeMetadataAndMessagingSamples() {
        UUID broker = UUID.randomUUID();
        Map<String, ComponentTemplate> templates = Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        cache.replaceGraph(2, List.of(
                new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                        new ComponentConfiguration("QUEUE_PRODUCER", Map.of("responseDelayMs", 25))),
                new ComponentDraft(broker, "rabbitmq", "tasks-broker", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(orders, "queue", broker)),
                null, templates);
        entityManager.flush();

        Execution execution = repository.saveAndFlush(new Execution(cache,
                Map.of(ComponentType.HTTP_SERVICE, 1, ComponentType.RABBITMQ, 1), null));
        Counters brokerCounters = new Counters(URI.create("http://c-" + broker + ":15692/metrics"),
                Map.of("messages_ready", MetricSeries.gauge("rabbitmq_queue_messages_ready", "messages"),
                        "messages_unacked", MetricSeries.gauge("rabbitmq_queue_messages_unacked", "messages"),
                        "messages_published", MetricSeries.counter("rabbitmq_global_messages_routed_total",
                                "messages")));
        ExecutionPlan plan = new ExecutionPlan("infracture-local-exec-" + execution.getId(),
                Map.of("io.infracture.instance", "local"),
                List.of(new Node(broker, "c-" + broker,
                        new ExecutionPlan.Container("rabbitmq:4-management-alpine", null, new RunAs(100, 101),
                                List.of(Storage.persistent("/var/lib/rabbitmq"))),
                        new Wiring(Map.of("RABBITMQ_DEFAULT_USER", "app"), Map.of("RABBITMQ_DEFAULT_PASS", broker),
                                List.of()),
                        new CommandProbe(List.of("rabbitmq-diagnostics", "-q", "check_port_connectivity"), 3, 5, 15,
                                60),
                        null, brokerCounters, new Limits(0.5, 384L << 20, 200))),
                null);
        execution.attachPlan(plan);
        repository.saveAndFlush(execution);

        Long brokerComponentId = execution.getComponents().stream()
                .filter(component -> component.getKey().equals(broker)).findFirst().orElseThrow().getId();
        samples.saveAndFlush(new MetricSample(brokerComponentId, Instant.parse("2026-11-29T19:00:00Z"), 2.5,
                145_000_000L, Map.of("messages_ready", 4.0, "messages_unacked", 0.0, "messages_published", 4.0)));
        entityManager.clear();

        Execution reopened = repository.findById(execution.getId()).orElseThrow();
        assertThat(reopened.getConnections()).containsExactly(new Connection(orders, "queue", broker));
        assertThat(reopened.getPlan().node(broker).container().storage())
                .containsExactly(Storage.persistent("/var/lib/rabbitmq"));
        assertThat(reopened.getPlan().node(broker).counters()).isEqualTo(brokerCounters);
        assertThat(reopened.getPlan().node(broker).counters().series().get("messages_ready").kind())
                .isEqualTo(MetricKind.GAUGE);
        assertThat(reopened.getPlan().node(broker).counters().series().get("messages_ready").unit())
                .isEqualTo("messages");
        List<MetricSample> storedSamples = samples
                .findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                        List.of(brokerComponentId), 0L, Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                        Limit.of(10));
        assertThat(storedSamples).singleElement().satisfies(sample -> assertThat(sample.getCounters())
                .containsEntry("messages_ready", 4.0)
                .containsEntry("messages_unacked", 0.0)
                .containsEntry("messages_published", 4.0));
    }

    @Test
    void migratesLegacyStringCounterSeriesToTypedMetricSeriesWithV26Sql() throws Exception {
        Execution execution = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        String legacyPlan = """
                {
                  "project": "infracture-local-exec-%d",
                  "labels": {"io.infracture.instance": "local"},
                  "nodes": [
                    {
                      "key": "%s",
                      "host": "c-%s",
                      "container": {"image": "infracture/demo-app:0.1.0", "command": null, "user": null, "storage": []},
                      "wiring": {"environment": {"APP_MODE": "STATELESS"}, "secrets": {}, "dependencies": []},
                      "health": {"type": "http", "port": 8080, "path": "/health", "intervalSeconds": 2,
                        "timeoutSeconds": 2, "retries": 15, "startPeriodSeconds": 60},
                      "evidence": "http://c-%s:8080/",
                      "counters": {
                        "endpoint": "http://c-%s:8080/metrics",
                        "series": {"requests": "infracture_requests_total", "errors": "infracture_request_errors_total"}
                      },
                      "limits": {"cpus": 0.5, "memoryBytes": 402653184, "pids": 200}
                    },
                    {
                      "key": "%s",
                      "host": "c-%s",
                      "container": {"image": "redis:8-alpine", "command": null, "user": {"uid": 999, "gid": 1000},
                        "storage": []},
                      "wiring": {"environment": {}, "secrets": {}, "dependencies": []},
                      "health": {"type": "command", "command": ["redis-cli", "ping"], "intervalSeconds": 2,
                        "timeoutSeconds": 2, "retries": 15, "startPeriodSeconds": 60},
                      "evidence": null,
                      "counters": null,
                      "limits": {"cpus": 0.5, "memoryBytes": 402653184, "pids": 200}
                    }
                  ],
                  "load": null
                }
                """.formatted(execution.getId(), orders, orders, orders, orders, redis, redis);
        entityManager.createNativeQuery("UPDATE executions SET plan = CAST(:plan AS JSONB) WHERE id = :id")
                .setParameter("plan", legacyPlan)
                .setParameter("id", execution.getId())
                .executeUpdate();
        String v26Sql;
        try (var stream = getClass().getClassLoader()
                .getResourceAsStream("db/migration/V26__type_execution_plan_metrics.sql")) {
            v26Sql = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }

        entityManager.flush();
        Session session = entityManager.unwrap(Session.class);
        int updated = session.doReturningWork(connection -> {
            try (var statement = connection.createStatement()) {
                return statement.executeUpdate(v26Sql);
            }
        });
        int secondRun = session.doReturningWork(connection -> {
            try (var statement = connection.createStatement()) {
                return statement.executeUpdate(v26Sql);
            }
        });
        entityManager.clear();

        assertThat(updated).isEqualTo(1);
        assertThat(secondRun).isZero();
        Execution migrated = repository.findById(execution.getId()).orElseThrow();
        assertThat(migrated.getPlan().node(orders).counters().series())
                .containsEntry("requests", MetricSeries.counter("infracture_requests_total"))
                .containsEntry("errors", MetricSeries.counter("infracture_request_errors_total"));
        assertThat(migrated.getPlan().node(redis).counters()).isNull();
    }

    @Test
    void persistsTypedStorageAndMigratesLegacyStringStoragePathsToEphemeralWithV40Sql() throws Exception {
        UUID database = UUID.randomUUID();
        Execution typed = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        ExecutionPlan typedPlan = new ExecutionPlan("infracture-local-exec-" + typed.getId(),
                Map.of("io.infracture.instance", "local"),
                List.of(new Node(database, "c-" + database,
                        new ExecutionPlan.Container("postgres:18.7-alpine", null, new RunAs(70, 70),
                                List.of(Storage.persistent("/var/lib/postgresql"),
                                        Storage.ephemeral("/var/run/postgresql"))),
                        new Wiring(Map.of("POSTGRES_DB", "app"), Map.of("POSTGRES_PASSWORD", database), List.of()),
                        new CommandProbe(List.of("pg_isready"), 2, 2, 15, 60), null, null,
                        new Limits(0.5, 384L << 20, 200))),
                null);
        typed.attachPlan(typedPlan);
        typed.requestStop();
        typed.beginStopping();
        typed.release();
        repository.saveAndFlush(typed);

        Execution legacy = repository.saveAndFlush(new Execution(queue, CONTRACTS, null));
        legacy.requestStop();
        legacy.beginStopping();
        legacy.release();
        repository.saveAndFlush(legacy);

        String legacyPlan = """
                {
                  "project": "infracture-local-exec-%d",
                  "labels": {"io.infracture.instance": "local"},
                  "nodes": [
                    {
                      "key": "%s",
                      "host": "c-%s",
                      "container": {"image": "postgres:18.7-alpine", "command": null, "user": {"uid": 70, "gid": 70},
                        "storage": ["/var/lib/postgresql", "/var/run/postgresql"]},
                      "wiring": {"environment": {"POSTGRES_DB": "app"}, "secrets": {}, "dependencies": []},
                      "health": {"type": "command", "command": ["pg_isready"], "intervalSeconds": 2,
                        "timeoutSeconds": 2, "retries": 15, "startPeriodSeconds": 60},
                      "evidence": null,
                      "counters": null,
                      "limits": {"cpus": 0.5, "memoryBytes": 402653184, "pids": 200}
                    },
                    {
                      "key": "%s",
                      "host": "c-%s",
                      "container": {"image": "redis:8-alpine", "command": null, "user": {"uid": 999, "gid": 1000},
                        "storage": []},
                      "wiring": {"environment": {}, "secrets": {}, "dependencies": []},
                      "health": {"type": "command", "command": ["redis-cli", "ping"], "intervalSeconds": 2,
                        "timeoutSeconds": 2, "retries": 15, "startPeriodSeconds": 60},
                      "evidence": null,
                      "counters": null,
                      "limits": {"cpus": 0.5, "memoryBytes": 402653184, "pids": 200}
                    }
                  ],
                  "load": null
                }
                """.formatted(legacy.getId(), database, database, redis, redis);
        entityManager.createNativeQuery("UPDATE executions SET plan = CAST(:plan AS JSONB) WHERE id = :id")
                .setParameter("plan", legacyPlan)
                .setParameter("id", legacy.getId())
                .executeUpdate();

        String v40Sql;
        try (var stream = getClass().getClassLoader()
                .getResourceAsStream("db/migration/V40__type_execution_plan_storage.sql")) {
            v40Sql = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }

        entityManager.flush();
        Session session = entityManager.unwrap(Session.class);
        int updated = session.doReturningWork(connection -> {
            try (var statement = connection.createStatement()) {
                return statement.executeUpdate(v40Sql);
            }
        });
        int secondRun = session.doReturningWork(connection -> {
            try (var statement = connection.createStatement()) {
                return statement.executeUpdate(v40Sql);
            }
        });
        entityManager.clear();

        assertThat(updated).isEqualTo(1);
        assertThat(secondRun).isZero();
        Execution reopenedTyped = repository.findById(typed.getId()).orElseThrow();
        assertThat(reopenedTyped.getPlan().node(database).container().storage())
                .containsExactly(Storage.persistent("/var/lib/postgresql"), Storage.ephemeral("/var/run/postgresql"));
        Execution migrated = repository.findById(legacy.getId()).orElseThrow();
        assertThat(migrated.getPlan().node(database).container().storage())
                .containsExactly(Storage.ephemeral("/var/lib/postgresql"), Storage.ephemeral("/var/run/postgresql"));
        assertThat(migrated.getPlan().node(redis).container().storage()).isEmpty();
    }

    @Test
    void persistsWorkerResultStoreDestinationsAndResultMetricsTiedToExecutedIdentity() {
        UUID workerKey = UUID.randomUUID();
        UUID brokerKey = UUID.randomUUID();
        UUID dbKey = UUID.randomUUID();
        Map<String, ComponentTemplate> templates = Map.of(
                "worker", new ComponentTemplate("worker", "Worker", ComponentType.WORKER, true,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3))),
                "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
        cache.replaceGraph(2, List.of(
                new ComponentDraft(workerKey, "worker", "results-worker", 0, 0,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 50, "failurePercent", 0, "maxAttempts", 3))),
                new ComponentDraft(brokerKey, "rabbitmq", "tasks-broker", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentDraft(dbKey, "postgresql", "results-db", 0, 0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(workerKey, "queue", brokerKey), new Connection(workerKey, "result", dbKey)),
                null, templates);
        entityManager.flush();

        Execution execution = repository.saveAndFlush(new Execution(cache,
                Map.of(ComponentType.WORKER, 2, ComponentType.RABBITMQ, 1, ComponentType.POSTGRESQL, 1), null));
        Counters workerCounters = new Counters(URI.create("http://c-" + workerKey + ":8080/metrics"),
                Map.of("tasks_completed", MetricSeries.counter("infracture_worker_tasks_completed_total", "tasks"),
                        "results_written", MetricSeries.counter("infracture_worker_results_written_total", "results"),
                        "results_write_failed",
                        MetricSeries.counter("infracture_worker_results_write_failed_total", "results")));
        ExecutionPlan plan = new ExecutionPlan("infracture-local-exec-" + execution.getId(),
                Map.of("io.infracture.instance", "local"),
                List.of(new Node(workerKey, "c-" + workerKey,
                        new ExecutionPlan.Container("infracture/demo-app:0.1.0", null, null, List.of()),
                        new Wiring(
                                Map.of("APP_ROLE", "worker", "RESULT_URL", "postgresql://c-" + dbKey + ":5432/app",
                                        "RESULT_USER", "app"),
                                Map.of("QUEUE_PASSWORD", brokerKey, "RESULT_PASSWORD", dbKey),
                                List.of(brokerKey, dbKey)),
                        new HttpProbe(8080, "/health", 2, 2, 15, 60),
                        null, workerCounters, new Limits(0.5, 384L << 20, 200))),
                null);
        execution.attachPlan(plan);
        repository.saveAndFlush(execution);

        Long workerComponentId = execution.getComponents().stream()
                .filter(component -> component.getKey().equals(workerKey)).findFirst().orElseThrow().getId();
        samples.saveAndFlush(new MetricSample(workerComponentId, Instant.parse("2026-12-06T12:00:00Z"), 4.2,
                160_000_000L, Map.of("tasks_completed", 8.0, "results_written", 8.0, "results_write_failed", 0.0)));
        entityManager.clear();

        Execution reopened = repository.findById(execution.getId()).orElseThrow();
        assertThat(reopened.getConnections()).containsExactlyInAnyOrder(
                new Connection(workerKey, "queue", brokerKey), new Connection(workerKey, "result", dbKey));
        Node savedWorker = reopened.getPlan().node(workerKey);
        assertThat(savedWorker.wiring().dependencies()).containsExactly(brokerKey, dbKey);
        assertThat(savedWorker.wiring().environment())
                .containsEntry("RESULT_URL", "postgresql://c-" + dbKey + ":5432/app")
                .doesNotContainKey("RESULT_PASSWORD");
        assertThat(savedWorker.wiring().secrets()).containsEntry("RESULT_PASSWORD", dbKey);
        assertThat(savedWorker.counters().series())
                .containsEntry("results_written",
                        MetricSeries.counter("infracture_worker_results_written_total", "results"))
                .containsEntry("results_write_failed",
                        MetricSeries.counter("infracture_worker_results_write_failed_total", "results"));

        List<MetricSample> stored = samples
                .findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                        List.of(workerComponentId), 0L, Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                        Limit.of(10));
        assertThat(stored).singleElement().satisfies(sample -> assertThat(sample.getCounters())
                .containsEntry("tasks_completed", 8.0)
                .containsEntry("results_written", 8.0)
                .containsEntry("results_write_failed", 0.0));
    }

    @Test
    void persistsLoadBalancerNodesBackendsConnectionsPlanAndPerBackendCounterSamples() {
        UUID lbKey = UUID.randomUUID();
        UUID api1Key = UUID.randomUUID();
        UUID api2Key = UUID.randomUUID();
        Map<String, ComponentTemplate> templates = Map.of(
                "load-balancer", new ComponentTemplate("load-balancer", "Load Balancer", ComponentType.LOAD_BALANCER,
                        true, new ComponentConfiguration("ROUND_ROBIN",
                                Map.of("healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2))),
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))));
        cache.replaceGraph(2, List.of(
                new ComponentDraft(lbKey, "load-balancer", "edge-lb", 0, 0,
                        new ComponentConfiguration("ROUND_ROBIN",
                                Map.of("healthCheckIntervalMs", 1000, "unhealthyThreshold", 2, "healthyThreshold", 2))),
                new ComponentDraft(api1Key, "http-service", "api-1", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                new ComponentDraft(api2Key, "http-service", "api-2", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(new Connection(lbKey, "backends", api1Key), new Connection(lbKey, "backends", api2Key)),
                null, templates);
        entityManager.flush();

        Execution execution = repository.saveAndFlush(new Execution(cache,
                Map.of(ComponentType.LOAD_BALANCER, 1, ComponentType.HTTP_SERVICE, 1), null));
        String req1 = "backend:" + api1Key + ":requests";
        String up1 = "backend:" + api1Key + ":up";
        Counters lbCounters = new Counters(
                URI.create("http://c-" + lbKey + ":8404/metrics?scope=backend&scope=server"),
                Map.of("requests", MetricSeries.counter("haproxy_backend_http_requests_total", null,
                        Map.of("proxy", "servers"), null),
                        "active_backends", MetricSeries.gauge("haproxy_backend_active_servers", null,
                                Map.of("proxy", "servers"), null),
                        req1, MetricSeries.counter("haproxy_server_http_requests_total", null,
                                Map.of("proxy", "servers", "server", "c-" + api1Key), api1Key),
                        up1, MetricSeries.gauge("haproxy_server_status", "state",
                                Map.of("proxy", "servers", "server", "c-" + api1Key, "state", "UP"), api1Key)));
        ExecutionPlan plan = new ExecutionPlan("infracture-local-exec-" + execution.getId(),
                Map.of("io.infracture.instance", "local"),
                List.of(new Node(lbKey, "c-" + lbKey,
                        new ExecutionPlan.Container("infracture/load-balancer:0.1.0", null, null, List.of()),
                        new Wiring(Map.of("HAPROXY_CONFIG", "global\n"), Map.of(), List.of(api1Key, api2Key)),
                        new HttpProbe(8404, "/health", 2, 2, 15, 30),
                        URI.create("http://c-" + lbKey + ":8080/"), lbCounters, new Limits(0.5, 384L << 20, 200))),
                null);
        execution.attachPlan(plan);
        repository.saveAndFlush(execution);

        Long lbComponentId = execution.getComponents().stream()
                .filter(component -> component.getKey().equals(lbKey)).findFirst().orElseThrow().getId();
        samples.saveAndFlush(new MetricSample(lbComponentId, Instant.parse("2026-12-08T12:00:00Z"), 1.5,
                64_000_000L, Map.of("requests", 25.0, "active_backends", 2.0, req1, 13.0, up1, 1.0)));
        entityManager.clear();

        Execution reopened = repository.findById(execution.getId()).orElseThrow();
        assertThat(reopened.getConnections()).containsExactlyInAnyOrder(
                new Connection(lbKey, "backends", api1Key), new Connection(lbKey, "backends", api2Key));
        Node savedLb = reopened.getPlan().node(lbKey);
        assertThat(savedLb.wiring().dependencies()).containsExactly(api1Key, api2Key);
        assertThat(savedLb.counters().series().get(req1).subject()).isEqualTo(api1Key);
        assertThat(savedLb.counters().series().get(up1).labels()).containsEntry("state", "UP");

        List<MetricSample> stored = samples
                .findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                        List.of(lbComponentId), 0L, Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                        Limit.of(10));
        assertThat(stored).singleElement().satisfies(sample -> assertThat(sample.getCounters())
                .containsEntry("requests", 25.0)
                .containsEntry("active_backends", 2.0)
                .containsEntry(req1, 13.0)
                .containsEntry(up1, 1.0));
    }

    @Test
    void persistsProxyPlanWithoutAlteringSnapshotConnectionsAndReadsNullProxyForLegacyPlans() {
        Execution withProxy = repository.saveAndFlush(new Execution(cache, CONTRACTS, null));
        ExecutionPlan.Proxy proxy = new ExecutionPlan.Proxy(
                "ghcr.io/shopify/toxiproxy:2.13.0@sha256:5d3dae09bc185dcc5ff6cf43abf6062a4a720aff0c4306a471e773acdcd107aa",
                "proxy-" + withProxy.getId(), 8474, new RunAs(65532, 65532), new Limits(0.5, 128L << 20, 64),
                List.of(new ExecutionPlan.Route(orders + ":cache:" + redis, "p-" + redis, 20000,
                        "c-" + redis + ":6379")));
        withProxy.attachPlan(new ExecutionPlan("infracture-local-exec-" + withProxy.getId(),
                Map.of("io.infracture.instance", "local"), List.of(), null, proxy));
        withProxy.requestStop();
        withProxy.beginStopping();
        withProxy.release();
        repository.saveAndFlush(withProxy);

        Execution withoutProxy = repository.saveAndFlush(new Execution(queue, CONTRACTS, null));
        withoutProxy.attachPlan(new ExecutionPlan("infracture-local-exec-" + withoutProxy.getId(),
                Map.of("io.infracture.instance", "local"), List.of(), null));
        repository.saveAndFlush(withoutProxy);
        entityManager.clear();

        Execution reopened = repository.findById(withProxy.getId()).orElseThrow();
        assertThat(reopened.getConnections()).containsExactly(new Connection(orders, "cache", redis));
        assertThat(reopened.getComponents()).extracting(ExecutedComponent::getKey).containsExactlyInAnyOrder(orders,
                redis);
        assertThat(reopened.getPlan().proxy()).isEqualTo(proxy);

        Execution reopenedLegacy = repository.findById(withoutProxy.getId()).orElseThrow();
        assertThat(reopenedLegacy.getPlan().proxy()).isNull();
    }

    private static Map<String, ComponentTemplate> catalogue() {
        return Map.of(
                "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "redis", new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
    }
}
