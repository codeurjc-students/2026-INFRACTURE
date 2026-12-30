package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.domain.StopCause;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.ScenarioService;
import es.codeurjc.infracture.project.application.ScenarioValidator;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.ValidationIssue;
import es.codeurjc.infracture.project.domain.ValidationIssue.Kind;
import es.codeurjc.infracture.project.domain.ValidationIssue.Severity;
import es.codeurjc.infracture.project.domain.ValidationIssue.Target;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.test.util.ReflectionTestUtils;

class ExecutionServiceTests {

    private static final Long OWNER_ID = 7L;
    private static final String OWNER = "alice@example.com";
    private static final UUID ORDERS = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
    private static final UUID BROKER = UUID.fromString("0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e");
    private static final UUID WORKER = UUID.fromString("4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f");
    private static final UUID DATABASE = UUID.fromString("7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a");
    private static final Map<String, Integer> HTTP_PARAMS = Map.of(
            "responseDelayMs", 0, "responseJitterMs", 0, "maxConcurrentRequests", 20, "errorRatePercent", 0);
    private static final Map<String, Integer> WORKER_PARAMS = Map.of(
            "processingMs", 100, "concurrency", 1, "failurePercent", 0, "maxAttempts", 3);
    private static final Map<String, Integer> PG_PARAMS = Map.of("queryDelayMs", 0);
    private static final Map<String, ComponentTemplate> TEMPLATES = Map.of(
            "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                    new ComponentConfiguration("STATELESS", HTTP_PARAMS)),
            "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                    new ComponentConfiguration("DEFAULT", Map.of())),
            "worker", new ComponentTemplate("worker", "Worker", ComponentType.WORKER, true,
                    new ComponentConfiguration("CONSUMER", WORKER_PARAMS)),
            "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                    new ComponentConfiguration("DEFAULT", PG_PARAMS)));

    private final ExecutionRepository repository = mock(ExecutionRepository.class);
    private final FaultActionRepository faultRepository = mock(FaultActionRepository.class);
    private final ScenarioService scenarioService = mock(ScenarioService.class);
    private final UserService userService = mock(UserService.class);
    private final ContractCatalog contracts = ContractCatalogs.standard();
    private static final Instant NOW = Instant.parse("2026-11-21T10:00:00Z");
    private final InMemoryExecutionEvents events = new InMemoryExecutionEvents();
    private final ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
    private final ExecutionService service = new ExecutionService(repository, faultRepository, scenarioService,
            new ScenarioValidator(contracts), contracts,
            new PlanCompiler(List.of(new HttpServiceDriver("infracture/demo-app:0.1.0")), "local",
                    "infracture/load-generator:0.1.0"),
            new ExecutionJournal(events.repository, repository, new LogRedactor(new ExecutionCredentials(), "", "")),
            EvidenceRetentionPolicy.DEFAULT,
            userService,
            eventPublisher,
            Clock.fixed(NOW, ZoneOffset.UTC));
    private final User alice = new User("alice", "hash", OWNER, "Alice", UserRole.USER);
    private final Project project = new Project(alice, "Lab", null);

    @BeforeEach
    void setUpOwner() {
        alice.setId(OWNER_ID);
        when(userService.requireActiveLockedUser(OWNER_ID)).thenReturn(alice);
    }

    @Test
    void reservesTheSavedRevisionWithItsContractVersions() {
        Scenario scenario = scenario(3L, stateless());
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());
        when(repository.saveAndFlush(any(Execution.class))).thenAnswer(invocation -> {
            Execution saved = invocation.getArgument(0);
            ReflectionTestUtils.setField(saved, "id", 12L);
            return saved;
        });

        Execution execution = service.run(OWNER_ID, 5L, 3L, 2).execution();

        assertThat(execution.getPhase()).isEqualTo(Phase.RESERVED);
        verify(eventPublisher).publishEvent(new ExecutionWorkEvent());
        assertThat(events.of(12L)).singleElement().satisfies(event -> {
            assertThat(event.getPayload()).isEqualTo(Map.of("type", "PHASE", "phase", "RESERVED"));
            assertThat(event.getAt()).isEqualTo(NOW);
        });
        assertThat(execution.getScenarioRevision()).isEqualTo(2);
        assertThat(execution.getComponents()).singleElement()
                .satisfies(component -> assertThat(component.getContractVersion())
                        .isEqualTo(contracts.find(ComponentType.HTTP_SERVICE).orElseThrow().version()));
        assertThat(execution.getPlan().project()).isEqualTo("infracture-local-exec-12");
    }

    @Test
    void returnsTheSameExecutionWhenTheSameRunArrivesAgain() {
        Scenario scenario = scenario(3L, stateless());
        Execution active = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.of(active));

        assertThat(service.run(OWNER_ID, 5L, 3L, 2).execution()).isSameAs(active);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsARunWhileAnotherScenarioIsRunning() {
        Execution other = new Execution(scenario(9L, stateless()), Map.of(ComponentType.HTTP_SERVICE, 1), null);
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless()));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.of(other));

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOf(ConflictException.class)
                .hasMessage("Another experiment is running. Run this scenario when it ends.");
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsRunWhenAccountWasDeactivatedBeforeAcquiringUserLock() {
        when(userService.requireActiveLockedUser(OWNER_ID))
                .thenThrow(new InsufficientAuthenticationException("Account is inactive"));

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");
        verify(scenarioService, never()).lockOwnScenario(any(), any(), any());
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsAnotherRevisionOfTheScenarioThatIsRunning() {
        Scenario scenario = scenario(3L, stateless());
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findByReleasedAtIsNull())
                .thenReturn(Optional.of(new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null)));

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 1))
                .isInstanceOf(ConflictException.class)
                .hasMessage("This scenario is already running revision 2.");
    }

    @Test
    void rejectsAStaleRevisionWithoutReserving() {
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless()));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 1))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The scenario was saved after revision 1. Reload it to run revision 2.");
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsNodesWhoseProfileNoDriverRuns() {
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless(), rabbitmq()));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOfSatisfying(ScenarioNotRunnableException.class,
                        exception -> assertThat(exception.getIssues()).containsExactly(new ValidationIssue(
                                Severity.ERROR, "UNSUPPORTED_IN_THIS_VERSION",
                                "broker cannot run yet: this version has no driver for RABBITMQ DEFAULT",
                                new Target(Kind.COMPONENT, BROKER.toString()), "profile")));
        verify(repository, never()).saveAndFlush(any());
    }

    // Run asks the drivers, so a type runs as soon as a driver declares its profile.
    @Test
    void reservesNodesOfAnyProfileADriverDeclares() {
        ExecutionService withBroker = new ExecutionService(repository, faultRepository, scenarioService,
                new ScenarioValidator(contracts), contracts,
                new PlanCompiler(List.of(new HttpServiceDriver("infracture/demo-app:0.1.0"), new StubRabbitmqDriver()),
                        "local", "infracture/load-generator:0.1.0"),
                new ExecutionJournal(events.repository, repository,
                        new LogRedactor(new ExecutionCredentials(), "", "")),
                EvidenceRetentionPolicy.DEFAULT,
                userService,
                eventPublisher,
                Clock.fixed(NOW, ZoneOffset.UTC));
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless(), rabbitmq()));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());
        when(repository.saveAndFlush(any(Execution.class))).thenAnswer(invocation -> {
            Execution saved = invocation.getArgument(0);
            ReflectionTestUtils.setField(saved, "id", 13L);
            return saved;
        });

        Execution execution = withBroker.run(OWNER_ID, 5L, 3L, 2).execution();

        assertThat(execution.getPlan().nodes()).extracting(node -> node.container().image())
                .containsExactlyInAnyOrder("infracture/demo-app:0.1.0", "rabbitmq:test");
    }

    @Test
    void rejectsConnectionsOnPortsThatADriverDoesNotSupportYet() {
        ComponentDriver queueOnlyWorkerDriver = new ComponentDriver() {
            @Override
            public ComponentType type() {
                return ComponentType.WORKER;
            }

            @Override
            public Set<String> profiles() {
                return Set.of("CONSUMER");
            }

            @Override
            public Set<String> ports() {
                return Set.of("queue");
            }

            @Override
            public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
                return new Service(new Container("infracture/demo-app:0.1.0", null, null, List.of()), Map.of(),
                        Map.of(), new HttpProbe(8080, "/health", 2, 2, 15, 60));
            }
        };
        ExecutionService withWorker = new ExecutionService(repository, faultRepository, scenarioService,
                new ScenarioValidator(contracts), contracts,
                new PlanCompiler(List.of(queueOnlyWorkerDriver,
                        new RabbitmqDriver("rabbitmq:test"), new PostgresqlDriver("postgres:test")),
                        "local", "infracture/load-generator:0.1.0"),
                new ExecutionJournal(events.repository, repository,
                        new LogRedactor(new ExecutionCredentials(), "", "")),
                EvidenceRetentionPolicy.DEFAULT,
                userService,
                eventPublisher,
                Clock.fixed(NOW, ZoneOffset.UTC));
        Scenario scenario = new Scenario(project, "Run", null);
        ReflectionTestUtils.setField(scenario, "id", 3L);
        scenario.replaceGraph(1, List.of(
                new ComponentDraft(WORKER, "worker", "tasks-worker", 0, 0,
                        new ComponentConfiguration("CONSUMER", WORKER_PARAMS)),
                rabbitmq(),
                new ComponentDraft(DATABASE, "postgresql", "results-db", 0, 0,
                        new ComponentConfiguration("DEFAULT", PG_PARAMS))),
                List.of(new Connection(WORKER, "queue", BROKER), new Connection(WORKER, "result", DATABASE)),
                null, TEMPLATES);
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());

        assertThatThrownBy(() -> withWorker.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOfSatisfying(ScenarioNotRunnableException.class,
                        exception -> assertThat(exception.getIssues()).containsExactly(new ValidationIssue(
                                Severity.ERROR, "UNSUPPORTED_IN_THIS_VERSION",
                                "tasks-worker cannot run yet: this version does not support port result on WORKER",
                                new Target(Kind.CONNECTION, WORKER + ":result:" + DATABASE), "result")));
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsAnEmptyScenario() {
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOfSatisfying(ScenarioNotRunnableException.class,
                        exception -> assertThat(exception.getIssues()).extracting(ValidationIssue::code)
                                .containsExactly("EMPTY_SCENARIO"));
    }

    @Test
    void turnsALostRaceForTheReservationIntoAConflict() {
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless()));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());
        when(repository.saveAndFlush(any(Execution.class))).thenThrow(new DataIntegrityViolationException("insert",
                new RuntimeException(
                        "duplicate key value violates unique constraint \"ux_executions_single_active\"")));

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOf(ConflictException.class)
                .hasMessage("Another experiment is running. Run this scenario when it ends.");
    }

    @Test
    void keepsOtherIntegrityErrorsUnchanged() {
        DataIntegrityViolationException failure = new DataIntegrityViolationException("insert",
                new RuntimeException("violates check constraint \"ck_executions_phase\""));
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless()));
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());
        when(repository.saveAndFlush(any(Execution.class))).thenThrow(failure);

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2)).isSameAs(failure);
    }

    @Test
    void recordsStopWithoutTouchingDocker() {
        Scenario scenario = scenario(3L, stateless());
        Execution active = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        ReflectionTestUtils.setField(active, "id", 12L);
        when(scenarioService.getScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findForUpdateById(12L)).thenReturn(Optional.of(active));

        Execution stopped = service.stop(OWNER, 5L, 3L, 12L).execution();
        service.stop(OWNER, 5L, 3L, 12L);

        assertThat(stopped.getStopCause()).isEqualTo(StopCause.STOP_REQUESTED);
        assertThat(stopped.getPhase()).isEqualTo(Phase.RESERVED);
        // A repeated Stop changes nothing, so it records nothing either.
        assertThat(events.of(12L)).singleElement().extracting(event -> event.getPayload())
                .isEqualTo(Map.of("type", "STOP", "cause", "STOP_REQUESTED"));
    }

    @Test
    void hidesExecutionsOfOtherScenariosFromStop() {
        when(scenarioService.getScenario(OWNER, 5L, 3L)).thenReturn(scenario(3L, stateless()));
        when(repository.findForUpdateById(12L))
                .thenReturn(
                        Optional.of(
                                new Execution(scenario(9L, stateless()), Map.of(ComponentType.HTTP_SERVICE, 1), null)));

        assertThatThrownBy(() -> service.stop(OWNER, 5L, 3L, 12L))
                .isInstanceOf(NotFoundException.class).hasMessage("Execution not found");
        assertThatThrownBy(() -> service.stop(OWNER, 5L, 3L, 13L))
                .isInstanceOf(NotFoundException.class).hasMessage("Execution not found");
    }

    @Test
    void findsTheLatestExecutionOfAnOwnScenario() {
        Scenario scenario = scenario(3L, stateless());
        Execution latest = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        when(scenarioService.getScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findFirstByScenarioIdOrderByCreatedAtDescIdDesc(3L)).thenReturn(Optional.of(latest));

        assertThat(service.getCurrent(OWNER, 5L, 3L)).get().extracting(ExecutionView::execution).isSameAs(latest);
    }

    @Test
    void publishesExecutionWorkEvenWhenRepeatingStopToRetryExhaustedCleanup() {
        Scenario scenario = scenario(3L, stateless());
        Execution execution = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        ReflectionTestUtils.setField(execution, "id", 12L);
        execution.requestStop();
        execution.beginStopping();
        execution.recordCleanupFailure("busy", NOW);
        execution.recordCleanupFailure("busy", NOW.plusSeconds(10));
        execution.recordCleanupFailure("busy", NOW.plusSeconds(30));
        assertThat(execution.isCleanupRetryNeeded()).isTrue();

        when(scenarioService.getScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findForUpdateById(12L)).thenReturn(Optional.of(execution));

        service.stop(OWNER, 5L, 3L, 12L);

        assertThat(execution.isCleanupRetryNeeded()).isFalse();
        verify(eventPublisher).publishEvent(new ExecutionWorkEvent());
    }

    private Scenario scenario(Long id, ComponentDraft... nodes) {
        Scenario scenario = new Scenario(project, "Run", null);
        ReflectionTestUtils.setField(scenario, "id", id);
        scenario.replaceGraph(1, List.of(nodes), List.of(), null, TEMPLATES);
        return scenario;
    }

    @Test
    void rejectsAScenarioThatExceedsTheMeasuredComponentQuotaWithoutReserving() {
        List<ComponentDraft> overQuota = java.util.stream.IntStream.range(0,
                ScenarioValidator.DEFAULT_MAX_COMPONENTS + 1)
                .mapToObj(index -> new ComponentDraft(UUID.randomUUID(), "http-service", "api-" + index, 0, 0,
                        new ComponentConfiguration("STATELESS", HTTP_PARAMS)))
                .toList();
        Scenario scenario = new Scenario(project, "Over quota", null);
        ReflectionTestUtils.setField(scenario, "id", 3L);
        scenario.replaceGraph(1, overQuota, List.of(), null, TEMPLATES);
        when(scenarioService.lockOwnScenario(OWNER, 5L, 3L)).thenReturn(scenario);
        when(repository.findByReleasedAtIsNull()).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.run(OWNER_ID, 5L, 3L, 2))
                .isInstanceOfSatisfying(ScenarioNotRunnableException.class,
                        exception -> assertThat(exception.getIssues()).extracting(ValidationIssue::code)
                                .containsExactly("SCENARIO_COMPONENT_LIMIT_EXCEEDED"));
        verify(repository, never()).saveAndFlush(any());
    }

    private static ComponentDraft stateless() {
        return new ComponentDraft(ORDERS, "http-service", "orders-api", 0, 0,
                new ComponentConfiguration("STATELESS", HTTP_PARAMS));
    }

    private static final class StubRabbitmqDriver implements ComponentDriver {

        @Override
        public ComponentType type() {
            return ComponentType.RABBITMQ;
        }

        @Override
        public Set<String> profiles() {
            return Set.of("DEFAULT");
        }

        @Override
        public Service service(ExecutedComponent component, Map<String, List<Dependency>> dependencies) {
            return new Service(new Container("rabbitmq:test", null, null, List.of()), Map.of(), Map.of(),
                    new HttpProbe(5672, "/", 2, 2, 15, 60));
        }
    }

    private static ComponentDraft rabbitmq() {
        return new ComponentDraft(BROKER, "rabbitmq", "broker", 0, 0, new ComponentConfiguration("DEFAULT", Map.of()));
    }
}
