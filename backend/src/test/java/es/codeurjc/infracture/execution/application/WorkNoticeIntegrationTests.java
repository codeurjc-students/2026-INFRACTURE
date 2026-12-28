package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.persistence.ComponentTemplateRepository;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.application.ScenarioService;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.DeletionWorkEvent;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.execution.reconciler.enabled=true",
        "infracture.execution.reconcile-interval=50ms",
        "infracture.execution.idle-review-interval=60s",
        "infracture.deletion.review-interval=50ms",
        "infracture.deletion.idle-review-interval=60s",
        "infracture.execution.cleanup-retry-pause=0s",
        "infracture.execution.metrics-interval=100ms" })
class WorkNoticeIntegrationTests {

    private static final UUID NODE = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
    private static final String PASSWORD = "A secure notice integration password 2026!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private ApplicationEventPublisher eventPublisher;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private ExecutionService executionService;

    @Autowired
    private UserService userService;

    @Autowired
    private ProjectService projectService;

    @Autowired
    private ScenarioService scenarioService;

    @Autowired
    private ComponentTemplateRepository templates;

    @Autowired
    private JdbcTemplate jdbc;

    @MockitoSpyBean
    private ExecutionRepository executions;

    @MockitoSpyBean
    private ScenarioRepository scenarios;

    @MockitoSpyBean
    private UserRepository users;

    @MockitoBean
    private RuntimeEngine engine;

    @MockitoBean
    private ServiceProbe probe;

    @MockitoBean
    private ObjectStorage storage;

    private TransactionTemplate transactions;
    private final AtomicBoolean failDown = new AtomicBoolean(false);

    @BeforeEach
    void setUp() throws Exception {
        transactions = new TransactionTemplate(transactionManager);
        failDown.set(false);
        when(engine.status(any())).thenReturn(new RuntimeStatus(Map.of(NODE, ComponentStatus.HEALTHY), null));
        when(engine.logs(any(), any())).thenReturn(List.of());
        when(engine.usage(any())).thenReturn(Map.of());
        when(probe.get(any())).thenReturn(null);
        doNothing().when(engine).up(any(), any());
        doAnswer(invocation -> {
            if (failDown.get()) {
                throw new RuntimeEngineException("volume in use");
            }
            return null;
        }).when(engine).down(any());
        jdbc.update("DELETE FROM executions");
        jdbc.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        jdbc.update("DELETE FROM scenarios");
        jdbc.update("DELETE FROM projects");
        jdbc.update("DELETE FROM users WHERE role <> 'ADMIN'");
        // Let startup scans settle into their 60 s idle wait before measuring calls.
        Thread.sleep(250);
    }

    @Test
    void restsWithoutDatabaseQueriesWhenIdleAndOnlyWakesAfterCommitNeverOnRollback() throws Exception {
        reset(executions, scenarios, users);

        Thread.sleep(600);
        assertThat(org.mockito.Mockito.mockingDetails(executions).getInvocations()).isEmpty();
        assertThat(org.mockito.Mockito.mockingDetails(scenarios).getInvocations()).isEmpty();
        assertThat(org.mockito.Mockito.mockingDetails(users).getInvocations()).isEmpty();

        transactions.executeWithoutResult(status -> {
            eventPublisher.publishEvent(new ExecutionWorkEvent());
            eventPublisher.publishEvent(new DeletionWorkEvent());
            status.setRollbackOnly();
        });
        Thread.sleep(300);
        assertThat(org.mockito.Mockito.mockingDetails(executions).getInvocations()).isEmpty();
        assertThat(org.mockito.Mockito.mockingDetails(scenarios).getInvocations()).isEmpty();
        assertThat(org.mockito.Mockito.mockingDetails(users).getInvocations()).isEmpty();

        transactions.executeWithoutResult(status -> {
            eventPublisher.publishEvent(new ExecutionWorkEvent());
            eventPublisher.publishEvent(new DeletionWorkEvent());
        });

        awaitUntil(() -> countInvocations(executions, "findForUpdateByReleasedAtIsNull") >= 1
                && countInvocations(scenarios, "findAllByDeletionRequestedAtIsNotNullOrderById") >= 1
                && countInvocations(users,
                        "findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc") >= 1,
                Duration.ofSeconds(3));
    }

    @Test
    void restsWhenCleanupRetriesAreExhaustedAndWakesImmediatelyOnRetryStop() throws Exception {
        User owner = userService.registerUser("retry_owner", "Retry Owner", "retry@example.test", PASSWORD);
        Project project = projectService.createProject(owner.getEmail(), "Retry Lab", null);
        Scenario scenario = scenarioService.createScenario(owner.getEmail(), project.getId(), "Stateless", null);
        ComponentTemplate http = templates.findByKey("http-service").orElseThrow();
        scenarioService.saveGraph(owner.getEmail(), project.getId(), scenario.getId(), 1,
                List.of(new ComponentDraft(NODE, http.getKey(), "orders-api", 0, 0,
                        new ComponentConfiguration("STATELESS",
                                Map.of("responseDelayMs", 0, "responseJitterMs", 0,
                                        "maxConcurrentRequests", 20, "errorRatePercent", 0)))),
                List.of(), null);

        Long executionId = executionService.run(owner.getId(), project.getId(), scenario.getId(), 2).execution()
                .getId();
        awaitUntil(() -> executionService.getOwn(owner.getEmail(), project.getId(), scenario.getId(), executionId)
                .execution().getPhase() == Phase.RUNNING, Duration.ofSeconds(5));

        failDown.set(true);
        executionService.stop(owner.getEmail(), project.getId(), scenario.getId(), executionId);

        awaitUntil(() -> executionService.getOwn(owner.getEmail(), project.getId(), scenario.getId(), executionId)
                .execution().isCleanupRetryNeeded(), Duration.ofSeconds(5));
        Thread.sleep(150);

        int beforeIdle = countInvocations(executions, "findForUpdateByReleasedAtIsNull");
        Thread.sleep(400);
        assertThat(countInvocations(executions, "findForUpdateByReleasedAtIsNull")).isEqualTo(beforeIdle);

        failDown.set(false);
        executionService.stop(owner.getEmail(), project.getId(), scenario.getId(), executionId);

        awaitUntil(() -> executionService.getOwn(owner.getEmail(), project.getId(), scenario.getId(), executionId)
                .execution().getPhase() == Phase.RELEASED, Duration.ofSeconds(3));
    }

    private static int countInvocations(Object spy, String methodName) {
        return (int) org.mockito.Mockito.mockingDetails(spy).getInvocations().stream()
                .filter(invocation -> invocation.getMethod().getName().equals(methodName))
                .count();
    }

    private static void awaitUntil(java.util.function.BooleanSupplier condition, Duration timeout)
            throws InterruptedException {
        Instant deadline = Instant.now().plus(timeout);
        while (!condition.getAsBoolean()) {
            assertThat(Instant.now()).isBefore(deadline);
            Thread.sleep(25);
        }
    }
}
