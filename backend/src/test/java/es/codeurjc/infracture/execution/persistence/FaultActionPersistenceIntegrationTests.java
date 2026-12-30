package es.codeurjc.infracture.execution.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.persistence.ComponentTemplateRepository;
import es.codeurjc.infracture.execution.application.EvidenceRetentionService;
import es.codeurjc.infracture.execution.application.FaultService;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultKind;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.FaultTargetKind;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.TestDatabase;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;

@SpringBootTest
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=false" })
class FaultActionPersistenceIntegrationTests {

    private static final UUID DB = UUID.fromString("7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a");

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private FaultActionRepository faults;

    @Autowired
    private ExecutionRepository executions;

    @Autowired
    private ExecutionEventRepository events;

    @Autowired
    private ScenarioRepository scenarios;

    @Autowired
    private ProjectRepository projects;

    @Autowired
    private UserRepository users;

    @Autowired
    private ComponentTemplateRepository templates;

    @Autowired
    private FaultService faultService;

    @Autowired
    private EvidenceRetentionService retentionService;

    private User owner;
    private Project project;
    private Scenario scenario;
    private Execution execution;

    @BeforeEach
    void setUp() {
        faults.deleteAllInBatch();
        events.deleteAllInBatch();
        executions.deleteAllInBatch();
        scenarios.deleteAllInBatch();
        projects.deleteAllInBatch();
        users.findByEmail("fault-owner@example.com").ifPresent(users::delete);

        owner = users.saveAndFlush(new User("faultowner", "hash", "fault-owner@example.com", "Owner", UserRole.USER));
        project = projects.saveAndFlush(new Project(owner, "Fault Lab", null));
        ComponentTemplate pg = templates.findByKey("postgresql").orElseThrow();
        scenario = new Scenario(project, "Fault Scenario", null);
        scenario.replaceGraph(1, List.of(new ComponentDraft(DB, pg.getKey(), "orders-db", 0, 0,
                new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 0)))), List.of(), null,
                Map.of(pg.getKey(), pg));
        scenario = scenarios.saveAndFlush(scenario);

        Execution reserved = new Execution(scenario, Map.of(ComponentType.POSTGRESQL, 1), null);
        reserved.startStarting();
        reserved.markRunning(Instant.now(), Duration.ofMinutes(30));
        execution = executions.saveAndFlush(reserved);
    }

    @Test
    void enforcesSingleOpenFaultPerTargetUnderDirectDuplicateInsertAndConcurrency() throws Exception {
        Instant now = Instant.now();
        FaultAction first = faults.saveAndFlush(FaultAction.request(
                execution.getId(), FaultTargetKind.COMPONENT, DB.toString(), FaultKind.STOP, owner.getId(), now));

        // Direct duplicate insert hits PostgreSQL partial unique index ux_fault_actions_one_open_per_target.
        assertThatThrownBy(() -> faults.saveAndFlush(FaultAction.request(
                execution.getId(), FaultTargetKind.COMPONENT, DB.toString(), FaultKind.STOP, owner.getId(), now)))
                .isInstanceOf(DataIntegrityViolationException.class);

        // Once ended, a second fault on the same component is allowed.
        first.markActive(now.plusSeconds(1));
        first.markEnded(now.plusSeconds(2));
        faults.saveAndFlush(first);

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<String> call1 = pool.submit(() -> concurrentRequest(ready, go));
            Future<String> call2 = pool.submit(() -> concurrentRequest(ready, go));
            ready.await();
            go.countDown();
            List<String> results = List.of(call1.get(), call2.get());
            assertThat(results).containsExactlyInAnyOrder("OK", "CONFLICT");
        }
        assertThat(faults.findByExecutionIdAndStatusInOrderByIdAsc(execution.getId(), FaultStatus.OPEN)).hasSize(1);
    }

    private String concurrentRequest(CountDownLatch ready, CountDownLatch go) throws InterruptedException {
        ready.countDown();
        go.await();
        try {
            faultService.requestFault(owner.getId(), owner.getEmail(), project.getId(), scenario.getId(),
                    execution.getId(), FaultKind.STOP, FaultTargetKind.COMPONENT, DB.toString());
            return "OK";
        } catch (ConflictException _) {
            return "CONFLICT";
        }
    }

    @Test
    void survivesEvidenceRetentionPurgeAndCascadesOnExecutionDeletion() {
        Instant old = Instant.now().minus(Duration.ofDays(45));
        FaultAction fault = FaultAction.request(
                execution.getId(), FaultTargetKind.COMPONENT, DB.toString(), FaultKind.STOP, owner.getId(), old);
        fault.markActive(old.plusSeconds(1));
        fault.markEnded(old.plusSeconds(10));
        faults.saveAndFlush(fault);
        events.saveAndFlush(ExecutionEvent.event(execution.getId(), DB, ExecutionEvent.FAULT,
                Map.of("faultId", fault.getId(), "faultKind", "STOP", "faultStatus", "ENDED"), old));

        execution.requestStop();
        execution.beginStopping();
        execution.release();
        executions.saveAndFlush(execution);

        retentionService.purge(Instant.now().plus(Duration.ofDays(60)));
        assertThat(events.findByExecutionIdAndKindNotOrderById(execution.getId(), ExecutionEvent.Kind.LOG)).isEmpty();
        assertThat(faults.findByExecutionIdOrderByIdAsc(execution.getId())).hasSize(1);

        executions.deleteById(execution.getId());
        executions.flush();
        assertThat(faults.findByExecutionIdOrderByIdAsc(execution.getId())).isEmpty();
    }
}
