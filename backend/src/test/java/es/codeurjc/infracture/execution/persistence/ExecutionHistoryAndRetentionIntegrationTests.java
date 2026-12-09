package es.codeurjc.infracture.execution.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.application.EvidenceRetentionPolicy;
import es.codeurjc.infracture.execution.application.EvidenceRetentionService;
import es.codeurjc.infracture.execution.application.EvidenceRetentionService.PurgeReport;
import es.codeurjc.infracture.execution.application.ExecutionHistorySort;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.domain.ExecutionEvent.Kind;
import es.codeurjc.infracture.execution.domain.MetricSample;
import es.codeurjc.infracture.execution.domain.Outcome;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.data.domain.Limit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
class ExecutionHistoryAndRetentionIntegrationTests {

    private static final Instant T0 = Instant.parse("2026-10-01T12:00:00Z");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private ExecutionRepository executions;

    @Autowired
    private ExecutionEventRepository events;

    @Autowired
    private MetricSampleRepository samples;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private NamedParameterJdbcTemplate namedJdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private User alice;
    private User bob;
    private Scenario aliceCache;
    private Scenario aliceQueue;
    private Scenario bobScenario;
    private final UUID orders = UUID.randomUUID();
    private final UUID redis = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM execution_counter_samples");
        jdbc.update("DELETE FROM execution_metric_samples");
        jdbc.update("DELETE FROM execution_events");
        jdbc.update("DELETE FROM executed_workloads");
        jdbc.update("DELETE FROM executed_connections");
        jdbc.update("DELETE FROM executed_components");
        jdbc.update("DELETE FROM executions");
        jdbc.update("DELETE FROM connections");
        jdbc.update("DELETE FROM components");
        jdbc.update("DELETE FROM scenarios");
        jdbc.update("DELETE FROM projects");
        jdbc.update("DELETE FROM users");
    }

    @Test
    void filtersOrdersPaginatesAndPreservesSnapshotAfterCanvasAndCatalogueChanges() {
        seedGraphFixtures();

        Execution shortRun = releaseRun(aliceCache, T0, T0.plusSeconds(15), false);
        Execution longRun = releaseRun(aliceCache, T0.plusSeconds(100), T0.plusSeconds(300), true);
        Execution otherScenarioRun = releaseRun(aliceQueue, T0.plusSeconds(400), T0.plusSeconds(460), false);
        Execution activeRun = reserveActive(aliceQueue, T0.plusSeconds(500));
        releaseRun(bobScenario, T0.plusSeconds(600), T0.plusSeconds(630), false);

        // Mutate scenario name, canvas nodes and catalogue metadata afterwards.
        aliceCache.changeDetails("Cache renamed", null);
        ComponentTemplate http = entityManager.createQuery(
                "SELECT t FROM ComponentTemplate t WHERE t.key = 'http-service'", ComponentTemplate.class)
                .getSingleResult();
        http.rename("Mutated HTTP label");
        http.setEnabled(false);
        aliceCache.replaceGraph(aliceCache.getRevision(), List.of(), List.of(), null, Map.of());
        entityManager.flush();
        entityManager.clear();

        // Owner scoping: Alice never sees Bob's execution.
        Page<Execution> allAlice = executions.searchOwnHistory(alice.getId(), null, false, null,
                Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                PageRequest.of(0, 10, ExecutionHistorySort.RECENT.toSort()));
        assertThat(allAlice.getContent()).extracting(Execution::getId)
                .containsExactly(activeRun.getId(), otherScenarioRun.getId(), longRun.getId(), shortRun.getId());

        // Sort by longest duration: active run (null duration) goes last.
        Page<Execution> longest = executions.searchOwnHistory(alice.getId(), null, false, null,
                Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                PageRequest.of(0, 10, ExecutionHistorySort.LONGEST.toSort()));
        assertThat(longest.getContent()).extracting(Execution::getId, Execution::getDurationSeconds)
                .containsExactly(
                        tuple(longRun.getId(), 200L),
                        tuple(otherScenarioRun.getId(), 60L),
                        tuple(shortRun.getId(), 15L),
                        tuple(activeRun.getId(), null));

        // Filter by scenario, outcome, activeOnly, and date window [from, to).
        assertThat(executions.searchOwnHistory(alice.getId(), aliceCache.getId(), false, Outcome.FAILED,
                Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                PageRequest.of(0, 10, ExecutionHistorySort.RECENT.toSort())).getContent())
                .extracting(Execution::getId).containsExactly(longRun.getId());

        assertThat(executions.searchOwnHistory(alice.getId(), null, true, null,
                Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"),
                PageRequest.of(0, 10, ExecutionHistorySort.RECENT.toSort())).getContent())
                .extracting(Execution::getId).containsExactly(activeRun.getId());

        assertThat(executions.searchOwnHistory(alice.getId(), null, false, null,
                T0.plusSeconds(50), T0.plusSeconds(450),
                PageRequest.of(0, 10, ExecutionHistorySort.OLDEST.toSort())).getContent())
                .extracting(Execution::getId).containsExactly(longRun.getId(), otherScenarioRun.getId());

        // Snapshot immutability after scenario rename, node deletion and catalogue edits.
        Execution reloaded = executions.findById(shortRun.getId()).orElseThrow();
        assertThat(reloaded.getEffectiveScenarioName()).isEqualTo("Cache flow");
        assertThat(reloaded.getScenarioRevision()).isEqualTo(2);
        assertThat(reloaded.getComponents()).extracting("name", "profile", "contractVersion")
                .containsExactlyInAnyOrder(
                        tuple("orders-api", "CACHE_ASIDE", 1),
                        tuple("orders-cache", "DEFAULT", 1));
        assertThat(reloaded.getConnections()).containsExactly(new Connection(orders, "cache", redis));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void purgesExpiredLogsAndTelemetryAtExactBoundariesWithoutLosingSnapshotsOrOtherAccounts() {
        var tx = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        record Fixtures(Long oldId, Long neverCollectedId, Long unexpiredBobId, Long activeId, Long oldCompId,
                Long bobCompId, Long activeCompId) {
        }
        Fixtures f = tx.execute(status -> {
            seedGraphFixtures();
            Execution oldRun = releaseRun(aliceCache, T0.minusSeconds(60), T0, false);
            Execution neverCollected = releaseRun(aliceQueue, T0.minusSeconds(30), T0, false);
            Execution bobUnexpired = releaseRun(bobScenario, T0.plus(Duration.ofDays(25)).minusSeconds(10),
                    T0.plus(Duration.ofDays(25)), false);
            Execution active = reserveActive(aliceQueue, T0);

            events.save(ExecutionEvent.event(oldRun.getId(), null, ExecutionEvent.PHASE, Map.of("phase", "RELEASED"),
                    T0));
            events.save(ExecutionEvent.state(oldRun.getId(), orders, "HEALTHY", T0));
            events.save(ExecutionEvent.log(oldRun.getId(), orders, "started orders-api", T0));
            Long oldCompId = oldRun.getComponents().getFirst().getId();
            samples.save(new MetricSample(oldCompId, T0, 12.5, 64_000_000L, Map.of("requests", 50.0)));

            // neverCollected has lifecycle events only: zero logs and zero metrics.
            events.save(ExecutionEvent.event(neverCollected.getId(), null, ExecutionEvent.PHASE,
                    Map.of("phase", "RELEASED"), T0));

            // Bob's unexpired run has all three categories.
            events.save(ExecutionEvent.event(bobUnexpired.getId(), null, ExecutionEvent.PHASE,
                    Map.of("phase", "RELEASED"), T0.plus(Duration.ofDays(25))));
            events.save(ExecutionEvent.log(bobUnexpired.getId(), null, "bob log", T0.plus(Duration.ofDays(25))));
            Long bobCompId = bobUnexpired.getComponents().getFirst().getId();
            samples.save(new MetricSample(bobCompId, T0.plus(Duration.ofDays(25)), 5.0, 32_000_000L,
                    Map.of("requests", 10.0)));

            // Active run created at T0 (unreleased): must never be purged while still active.
            events.save(ExecutionEvent.event(active.getId(), null, ExecutionEvent.PHASE, Map.of("phase", "RUNNING"),
                    T0));
            events.save(ExecutionEvent.log(active.getId(), null, "active log", T0));
            Long activeCompId = active.getComponents().getFirst().getId();
            samples.save(new MetricSample(activeCompId, T0, 8.0, 16_000_000L, Map.of()));

            return new Fixtures(oldRun.getId(), neverCollected.getId(), bobUnexpired.getId(), active.getId(),
                    oldCompId, bobCompId, activeCompId);
        });

        EvidenceRetentionService retention = new EvidenceRetentionService(
                namedJdbc, Clock.fixed(T0, ZoneOffset.UTC), transactionManager, EvidenceRetentionPolicy.DEFAULT);

        // 1 ns before 7 days: nothing expires yet.
        assertThat(retention.purge(T0.plus(Duration.ofDays(7)).minusNanos(1)))
                .isEqualTo(new PurgeReport(0, 0, 0));

        // Exactly at 7 days: only oldRun's LOGs expire; events, metrics, neverCollected, Bob and active stay intact.
        Instant day7 = T0.plus(Duration.ofDays(7));
        assertThat(retention.purge(day7)).isEqualTo(new PurgeReport(1, 0, 0));
        // Second call at the same instant is idempotent.
        assertThat(retention.purge(day7)).isEqualTo(new PurgeReport(0, 0, 0));

        tx.executeWithoutResult(status -> {
            Execution oldRun = executions.findById(f.oldId()).orElseThrow();
            assertThat(oldRun.getLogsPurgedAt()).isEqualTo(day7);
            assertThat(oldRun.getEventsPurgedAt()).isNull();
            assertThat(oldRun.getMetricsPurgedAt()).isNull();
            assertThat(events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(
                    f.oldId(), List.of(Kind.LOG), 0, Limit.of(10))).isEmpty();
            assertThat(events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(
                    f.oldId(), List.of(Kind.EVENT, Kind.STATE), 0, Limit.of(10))).hasSize(2);

            Execution never = executions.findById(f.neverCollectedId()).orElseThrow();
            assertThat(never.getLogsPurgedAt()).isNull();
            assertThat(never.getEventsPurgedAt()).isNull();
            assertThat(never.getMetricsPurgedAt()).isNull();
        });

        // 1 ns before 30 days: events and metrics have not expired yet.
        assertThat(retention.purge(T0.plus(Duration.ofDays(30)).minusNanos(1)))
                .isEqualTo(new PurgeReport(0, 0, 0));

        // Exactly at 30 days: oldRun's events + metrics (+ counter cascade) expire; neverCollected's events expire
        // while its logs/metrics stay null (never collected); snapshots, Bob and active run survive intact.
        Instant day30 = T0.plus(Duration.ofDays(30));
        assertThat(retention.purge(day30)).isEqualTo(new PurgeReport(0, 3, 1));
        assertThat(retention.purge(day30)).isEqualTo(new PurgeReport(0, 0, 0));

        tx.executeWithoutResult(status -> {
            Execution oldRun = executions.findById(f.oldId()).orElseThrow();
            assertThat(oldRun.getLogsPurgedAt()).isEqualTo(day7);
            assertThat(oldRun.getEventsPurgedAt()).isEqualTo(day30);
            assertThat(oldRun.getMetricsPurgedAt()).isEqualTo(day30);
            // Summary, snapshot and identities survive purge.
            assertThat(oldRun.getOutcome()).isEqualTo(Outcome.COMPLETED);
            assertThat(oldRun.getEffectiveScenarioName()).isEqualTo("Cache flow");
            assertThat(oldRun.getComponents()).hasSize(2);
            assertThat(oldRun.getConnections()).hasSize(1);
            assertThat(samples.findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                    List.of(f.oldCompId()), 0, Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"), Limit.of(10)))
                    .isEmpty();

            Execution never = executions.findById(f.neverCollectedId()).orElseThrow();
            assertThat(never.getLogsPurgedAt()).isNull();
            assertThat(never.getEventsPurgedAt()).isEqualTo(day30);
            assertThat(never.getMetricsPurgedAt()).isNull();

            // Bob's unexpired evidence and Alice's active run remain untouched.
            assertThat(events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(
                    f.unexpiredBobId(), List.of(Kind.LOG, Kind.EVENT, Kind.STATE), 0, Limit.of(10))).hasSize(2);
            assertThat(samples.findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                    List.of(f.bobCompId()), 0, Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"), Limit.of(10)))
                    .hasSize(1);
            assertThat(events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(
                    f.activeId(), List.of(Kind.LOG, Kind.EVENT, Kind.STATE), 0, Limit.of(10))).hasSize(2);
            assertThat(samples.findByExecutedComponentIdInAndIdGreaterThanAndSampledAtBetweenOrderById(
                    List.of(f.activeCompId()), 0, Instant.EPOCH, Instant.parse("9999-12-31T23:59:59Z"), Limit.of(10)))
                    .hasSize(1);
        });
    }

    private void seedGraphFixtures() {
        alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        bob = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        entityManager.persist(alice);
        entityManager.persist(bob);

        Project aliceProject = new Project(alice, "Alice Lab", null);
        Project bobProject = new Project(bob, "Bob Lab", null);
        entityManager.persist(aliceProject);
        entityManager.persist(bobProject);

        ComponentTemplate http = entityManager.createQuery(
                "SELECT t FROM ComponentTemplate t WHERE t.key = 'http-service'", ComponentTemplate.class)
                .getSingleResult();
        ComponentTemplate redisTemplate = entityManager.createQuery(
                "SELECT t FROM ComponentTemplate t WHERE t.key = 'redis'", ComponentTemplate.class)
                .getSingleResult();

        aliceCache = new Scenario(aliceProject, "Cache flow", null);
        aliceCache.replaceGraph(1,
                List.of(
                        new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                                new ComponentConfiguration("CACHE_ASIDE",
                                        Map.of("responseDelayMs", 10, "cacheTtlSeconds", 30))),
                        new ComponentDraft(redis, "redis", "orders-cache", 200, 0,
                                new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(orders, "cache", redis)),
                null,
                Map.of("http-service", http, "redis", redisTemplate));
        entityManager.persist(aliceCache);

        aliceQueue = new Scenario(aliceProject, "Queue flow", null);
        aliceQueue.replaceGraph(1,
                List.of(new ComponentDraft(UUID.randomUUID(), "http-service", "api", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(), null, Map.of("http-service", http));
        entityManager.persist(aliceQueue);

        bobScenario = new Scenario(bobProject, "Bob flow", null);
        bobScenario.replaceGraph(1,
                List.of(new ComponentDraft(UUID.randomUUID(), "http-service", "bob-api", 0, 0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(), null, Map.of("http-service", http));
        entityManager.persist(bobScenario);
        entityManager.flush();
    }

    private Execution releaseRun(Scenario scenario, Instant createdAt, Instant releasedAt, boolean failed) {
        Execution execution = new Execution(scenario,
                Map.of(ComponentType.HTTP_SERVICE, 1, ComponentType.REDIS, 1), null);
        execution.startStarting();
        if (failed) {
            execution.fail("boom");
        } else {
            execution.requestStop();
        }
        execution.beginStopping();
        execution.release();
        executions.saveAndFlush(execution);
        jdbc.update("UPDATE executions SET created_at = ?, released_at = ? WHERE id = ?",
                Timestamp.from(createdAt), Timestamp.from(releasedAt), execution.getId());
        entityManager.flush();
        entityManager.clear();
        Execution reloaded = executions.findById(execution.getId()).orElseThrow();
        reloaded.getComponents().size();
        return reloaded;
    }

    private Execution reserveActive(Scenario scenario, Instant createdAt) {
        Execution execution = new Execution(scenario,
                Map.of(ComponentType.HTTP_SERVICE, 1, ComponentType.REDIS, 1), null);
        executions.saveAndFlush(execution);
        jdbc.update("UPDATE executions SET created_at = ? WHERE id = ?",
                Timestamp.from(createdAt), execution.getId());
        entityManager.flush();
        entityManager.clear();
        Execution reloaded = executions.findById(execution.getId()).orElseThrow();
        reloaded.getComponents().size();
        return reloaded;
    }
}
