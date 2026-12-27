package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.persistence.ExecutionEventRepository;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.persistence.EntityManager;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

// Two writers only meet when each one commits its own transaction, so these tests commit for real.
@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class ExecutionJournalIntegrationTests {

    private static final Duration PATIENCE = Duration.ofSeconds(10);
    private static final UUID ORDERS = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
    private static final Instant NOW = Instant.parse("2026-12-27T10:00:00Z");

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private ExecutionRepository executions;

    @Autowired
    private ExecutionEventRepository events;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final ExecutorService writers = Executors.newVirtualThreadPerTaskExecutor();
    private TransactionTemplate transactions;
    private ExecutionJournal journal;
    private Execution execution;

    // What the reconciler writes while a Stop can arrive.
    enum Write {
        LOGS, STATES, RESPONSE
    }

    @BeforeEach
    void reserve() {
        transactions = new TransactionTemplate(transactionManager);
        journal = new ExecutionJournal(events, executions, new LogRedactor(new ExecutionCredentials(), "", ""));
        execution = transactions.execute(status -> {
            User owner = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
            entityManager.persist(owner);
            Project lab = new Project(owner, "Lab", null);
            entityManager.persist(lab);
            Scenario scenario = new Scenario(lab, "Run", null);
            entityManager.persist(scenario);
            ComponentConfiguration stateless = new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0));
            scenario.replaceGraph(1, List.of(new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                    stateless)), List.of(), null, Map.of("http-service",
                            new ComponentTemplate("http-service",
                                    "HTTP Service", ComponentType.HTTP_SERVICE, true, stateless)));
            Execution reserved = executions.saveAndFlush(
                    new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null));
            reserved.attachPlan(new PlanCompiler(List.of(new HttpServiceDriver("image")), "local", "k6")
                    .compile(reserved));
            return reserved;
        });
    }

    @AfterEach
    void clear() {
        writers.shutdownNow();
        jdbc.update("DELETE FROM executions");
        jdbc.update("DELETE FROM scenarios");
        jdbc.update("DELETE FROM projects");
        jdbc.update("DELETE FROM users WHERE username = 'alice'");
    }

    // PostgreSQL hands out the id at the insert, not at the commit. If Stop could commit a higher id first,
    // an observer would move its cursor past the write still open and never see it.
    @ParameterizedTest
    @EnumSource
    void makesStopWaitForTheWriteInProgressSoAnObserverSkipsNothing(Write write) throws Exception {
        CountDownLatch written = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        Future<?> first = writers.submit(() -> transactions.executeWithoutResult(status -> {
            write(write);
            written.countDown();
            await(commit);
        }));
        await(written);
        Future<?> stop = writers.submit(() -> transactions.executeWithoutResult(status -> stop()));
        boolean stopWaited = waitsForALock(stop);

        List<Long> received = new ArrayList<>(readAfter(0));
        commit.countDown();
        first.get(PATIENCE.toSeconds(), TimeUnit.SECONDS);
        stop.get(PATIENCE.toSeconds(), TimeUnit.SECONDS);
        received.addAll(readAfter(received.isEmpty() ? 0 : received.getLast()));

        List<Long> stored = jdbc.queryForList("SELECT id FROM execution_events ORDER BY id", Long.class);
        assertThat(stored).hasSize(2);
        assertThat(received).isEqualTo(stored);
        assertThat(stopWaited).isTrue();
    }

    private void write(Write write) {
        switch (write) {
            case LOGS -> journal.recordLogs(execution, List.of(new LogLine(ORDERS, NOW, "ready")), null);
            case STATES -> journal.recordStates(execution.getId(), Map.of(ORDERS, ComponentStatus.HEALTHY), NOW);
            case RESPONSE -> journal.recordResponse(execution.getId(), ORDERS, "{}", NOW);
        }
    }

    // As ExecutionService does it: on the locked row.
    private void stop() {
        Execution locked = executions.findForUpdateById(execution.getId()).orElseThrow();
        ExecutionJournal.Mark before = ExecutionJournal.mark(locked);
        locked.requestStop();
        journal.recordChanges(before, locked, NOW);
    }

    private List<Long> readAfter(long cursor) {
        return events.findTop200ByExecutionIdAndIdGreaterThanOrderById(execution.getId(), cursor).stream()
                .map(ExecutionEvent::getId).toList();
    }

    // True once PostgreSQL holds the writer at a lock; false if it finished without waiting.
    private boolean waitsForALock(Future<?> writer) throws InterruptedException {
        long deadline = System.nanoTime() + PATIENCE.toNanos();
        while (!writer.isDone()) {
            Integer waiting = jdbc.queryForObject("""
                    SELECT count(*) FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'""", Integer.class);
            if (waiting != null && waiting > 0) {
                return true;
            }
            assertThat(System.nanoTime()).as("waited %s", PATIENCE).isLessThan(deadline);
            Thread.sleep(20);
        }
        return false;
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(PATIENCE.toSeconds(), TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new AssertionError(exception);
        }
    }
}
