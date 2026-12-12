package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.catalog.application.LoadBalancerDefinition;
import es.codeurjc.infracture.catalog.application.PostgresqlDefinition;
import es.codeurjc.infracture.catalog.application.RabbitmqDefinition;
import es.codeurjc.infracture.catalog.application.RedisDefinition;
import es.codeurjc.infracture.catalog.application.WorkerDefinition;
import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ComponentTypeDefinition;
import es.codeurjc.infracture.catalog.domain.PortContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.ValidationIssue;
import es.codeurjc.infracture.project.domain.ValidationIssue.Kind;
import es.codeurjc.infracture.project.domain.ValidationIssue.Severity;
import es.codeurjc.infracture.project.domain.ValidationIssue.Target;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ScenarioValidatorTests {

    private static final UUID ORDERS = UUID.randomUUID();
    private static final UUID CACHE = UUID.randomUUID();
    private static final UUID DATABASE = UUID.randomUUID();
    private static final UUID WORKER = UUID.randomUUID();
    private static final UUID BROKER = UUID.randomUUID();
    private static final UUID GATEWAY = UUID.randomUUID();
    private static final UUID PRODUCER = UUID.randomUUID();
    private static final UUID BALANCER = UUID.randomUUID();
    private static final UUID BACKEND_TWO = UUID.randomUUID();
    private static final Target LOAD = new Target(Kind.WORKLOAD, null);

    private final ScenarioValidator validator = new ScenarioValidator(ContractCatalogs.standard());
    private final Scenario scenario = new Scenario(new Project(
            new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Cache lab", null),
            "Cold cache", null);
    private final Map<String, ComponentTemplate> templates = Map.of(
            "http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                    new ComponentConfiguration("STATELESS", httpParams(0))),
            "redis",
            new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                    new ComponentConfiguration("DEFAULT", Map.of())),
            "postgresql", new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL, true,
                    new ComponentConfiguration("DEFAULT", pgParams())),
            "rabbitmq", new ComponentTemplate("rabbitmq", "RabbitMQ", ComponentType.RABBITMQ, true,
                    new ComponentConfiguration("DEFAULT", Map.of())),
            "worker", new ComponentTemplate("worker", "Worker", ComponentType.WORKER, true,
                    new ComponentConfiguration("CONSUMER", workerParams())),
            "load-balancer", new ComponentTemplate("load-balancer", "Load Balancer", ComponentType.LOAD_BALANCER, true,
                    new ComponentConfiguration("ROUND_ROBIN",
                            Map.of("healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2))));

    @Test
    void findsNoIssuesInAGraphThatFollowsItsContracts() {
        scenario.replaceGraph(1, List.of(
                node(ORDERS, "http-service", "orders-api", "STATELESS", httpParams(250)),
                node(CACHE, "redis", "cache", "DEFAULT", Map.of())), List.of(), null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).isEmpty();
    }

    @Test
    void reportsContractProblemsAsErrorsOnTheNodeAndField() {
        scenario.replaceGraph(1, List.of(
                node(ORDERS, "http-service", "orders-api", "STATELESS", httpParams(9000)),
                node(CACHE, "redis", "cache", "CACHE_ASIDE", Map.of())), List.of(), null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "responseDelayMs must be between 0 and 5000",
                        new Target(Kind.COMPONENT, ORDERS.toString()), "responseDelayMs"),
                new ValidationIssue(Severity.ERROR, "UNKNOWN_PROFILE", "REDIS has no profile CACHE_ASIDE",
                        new Target(Kind.COMPONENT, CACHE.toString()), "profile"));
    }

    @Test
    void acceptsConnectionsWhoseTargetOffersWhatThePortNeeds() {
        scenario.replaceGraph(1, List.of(
                node(ORDERS, "http-service", "orders-api", "CACHE_ASIDE", cacheAsideParams()),
                node(CACHE, "redis", "cache", "DEFAULT", Map.of()),
                node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams()),
                node(BROKER, "rabbitmq", "tasks", "DEFAULT", Map.of()),
                node(WORKER, "worker", "worker", "CONSUMER", workerParams())),
                List.of(
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(ORDERS, "database", DATABASE),
                        new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).isEmpty();
    }

    @Test
    void reportsConnectionsThatTheirProfileNoLongerAllowsAsErrors() {
        scenario.replaceGraph(1, List.of(
                node(ORDERS, "http-service", "orders-api", "STATELESS", httpParams(0)),
                node(WORKER, "worker", "worker", "CONSUMER", workerParams()),
                node(CACHE, "redis", "cache", "DEFAULT", Map.of())),
                List.of(
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(WORKER, "queue", CACHE)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "UNKNOWN_PORT", "orders-api has no port cache in profile STATELESS",
                        new Target(Kind.CONNECTION, ORDERS + ":cache:" + CACHE), "cache"),
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "Port queue of worker needs MESSAGE_BROKER, which cache does not offer",
                        new Target(Kind.CONNECTION, WORKER + ":queue:" + CACHE), "queue"));
    }

    @Test
    void leavesConnectionsOfAnUnknownProfileToTheProfileIssue() {
        scenario.replaceGraph(1, List.of(
                node(ORDERS, "http-service", "orders-api", "LEGACY", Map.of()),
                node(CACHE, "redis", "cache", "LEGACY", Map.of()),
                node(WORKER, "worker", "worker", "CONSUMER", workerParams())),
                List.of(
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(WORKER, "result", CACHE)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).extracting(ValidationIssue::code)
                .containsExactly("UNKNOWN_PROFILE", "UNKNOWN_PROFILE", "MISSING_CONNECTION");
    }

    @Test
    void reportsPortsWithFewerConnectionsThanTheirMinimumOnTheNode() {
        scenario.replaceGraph(1, List.of(
                node(ORDERS, "http-service", "orders-api", "DATABASE_CRUD", httpParams(0)),
                node(WORKER, "worker", "worker", "CONSUMER", workerParams())), List.of(), null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "MISSING_CONNECTION",
                        "orders-api needs at least 1 connection on port database",
                        new Target(Kind.COMPONENT, ORDERS.toString()), "database"),
                new ValidationIssue(Severity.ERROR, "MISSING_CONNECTION",
                        "worker needs at least 1 connection on port queue",
                        new Target(Kind.COMPONENT, WORKER.toString()), "queue"));
    }

    @Test
    void reportsPortsWithMoreConnectionsThanTheirMaximumOnTheNode() {
        scenario.replaceGraph(1, List.of(
                node(WORKER, "worker", "worker", "CONSUMER", workerParams()),
                node(BROKER, "rabbitmq", "tasks", "DEFAULT", Map.of()),
                node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams()),
                node(CACHE, "redis", "cache", "DEFAULT", Map.of())),
                List.of(
                        new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE),
                        new Connection(WORKER, "result", CACHE)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "TOO_MANY_CONNECTIONS",
                        "worker accepts at most 1 connection on port result",
                        new Target(Kind.COMPONENT, WORKER.toString()), "result"));
    }

    @Test
    void reportsTheConnectionThatClosesEachCycleIncludingSelfCalls() {
        scenario.replaceGraph(1, List.of(
                node(GATEWAY, "http-service", "gateway", "DOWNSTREAM_HTTP", downstreamParams()),
                node(ORDERS, "http-service", "orders-api", "DOWNSTREAM_HTTP", downstreamParams()),
                node(CACHE, "http-service", "echo", "DOWNSTREAM_HTTP", downstreamParams())),
                List.of(
                        new Connection(GATEWAY, "downstream", ORDERS),
                        new Connection(ORDERS, "downstream", GATEWAY),
                        new Connection(CACHE, "downstream", CACHE)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "DEPENDENCY_CYCLE",
                        "orders-api → gateway closes a dependency cycle",
                        new Target(Kind.CONNECTION, ORDERS + ":downstream:" + GATEWAY), "downstream"),
                new ValidationIssue(Severity.ERROR, "DEPENDENCY_CYCLE", "echo → echo closes a dependency cycle",
                        new Target(Kind.CONNECTION, CACHE + ":downstream:" + CACHE), "downstream"));
    }

    @Test
    void acceptsAcyclicChainsAndSharedDependencies() {
        scenario.replaceGraph(1, List.of(
                node(GATEWAY, "http-service", "gateway", "DOWNSTREAM_HTTP", downstreamParams()),
                node(ORDERS, "http-service", "orders-api", "CACHE_ASIDE", cacheAsideParams()),
                node(CACHE, "redis", "cache", "DEFAULT", Map.of()),
                node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams()),
                node(PRODUCER, "http-service", "tasks-api", "QUEUE_PRODUCER", httpParams(0)),
                node(BROKER, "rabbitmq", "tasks", "DEFAULT", Map.of()),
                node(WORKER, "worker", "worker", "CONSUMER", workerParams())),
                List.of(
                        new Connection(GATEWAY, "downstream", ORDERS),
                        new Connection(ORDERS, "cache", CACHE),
                        new Connection(ORDERS, "database", DATABASE),
                        new Connection(PRODUCER, "queue", BROKER),
                        new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).isEmpty();
    }

    @Test
    void reportsAnEmptyScenarioAsAnErrorOnTheScenario() {
        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "EMPTY_SCENARIO", "Add at least one component to run the scenario",
                        new Target(Kind.SCENARIO, null), null));
    }

    @Test
    void warnsWhenTasksReachABrokerThatNoWorkerConsumes() {
        scenario.replaceGraph(1, List.of(
                node(PRODUCER, "http-service", "tasks-api", "QUEUE_PRODUCER", httpParams(0)),
                node(BROKER, "rabbitmq", "tasks", "DEFAULT", Map.of())),
                List.of(
                        new Connection(PRODUCER, "queue", BROKER)),
                null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.WARNING, "NO_CONSUMER",
                        "Tasks published to tasks accumulate because no Worker consumes them",
                        new Target(Kind.COMPONENT, BROKER.toString()), null));
    }

    // A broker is consumed through a port that consumes, whatever the type of the node that reads from it.
    @Test
    void decidesWhetherABrokerIsConsumedByThePortThatReadsFromIt() {
        PortContract publishes = new PortContract("queue", "Publishes to", List.of(Capability.MESSAGE_BROKER), 1, 1);
        PortContract consumes = new PortContract("queue", "Consumes from", List.of(Capability.MESSAGE_BROKER), 1, 1,
                true);
        TemplateContract polling = new TemplateContract(ComponentType.HTTP_SERVICE, 1, List.of(
                new ProfileContract("QUEUE_PRODUCER", List.of(), List.of(publishes), List.of(Capability.HTTP)),
                new ProfileContract("POLLER", List.of(), List.of(consumes), List.of(Capability.HTTP))));
        ContractCatalog catalog = new ContractCatalog(List.of(definition(polling), new WorkerDefinition(),
                new PostgresqlDefinition(), new RedisDefinition(), new RabbitmqDefinition(),
                new LoadBalancerDefinition()), List.of());
        scenario.replaceGraph(1, List.of(
                node(PRODUCER, "http-service", "tasks-api", "QUEUE_PRODUCER", Map.of()),
                node(GATEWAY, "http-service", "poller", "POLLER", Map.of()),
                node(BROKER, "rabbitmq", "tasks", "DEFAULT", Map.of())),
                List.of(
                        new Connection(PRODUCER, "queue", BROKER),
                        new Connection(GATEWAY, "queue", BROKER)),
                null, templates);

        assertThat(withoutLoad(new ScenarioValidator(catalog).validate(scenario))).isEmpty();
    }

    @Test
    void reportsATypeWithoutContractInsteadOfFailing() {
        ContractCatalog empty = org.mockito.Mockito.mock(ContractCatalog.class);
        org.mockito.Mockito.when(empty.find(ComponentType.REDIS)).thenReturn(java.util.Optional.empty());
        scenario.replaceGraph(1, List.of(node(CACHE, "redis", "cache", "DEFAULT", Map.of())), List.of(), null,
                templates);

        assertThat(withoutLoad(new ScenarioValidator(empty).validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "UNKNOWN_TYPE", "REDIS has no contract",
                        new Target(Kind.COMPONENT, CACHE.toString()), null));
    }

    @Test
    void reportsDisabledTemplateAsErrorBlockingRunUntilReEnabled() {
        scenario.replaceGraph(1, List.of(stateless(ORDERS)), List.of(), null, templates);
        ComponentTemplate disabledHttp = new ComponentTemplate("http-service", "HTTP Service",
                ComponentType.HTTP_SERVICE, false,
                new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        ScenarioValidator withDisabled = new ScenarioValidator(ContractCatalogs.standard(),
                keys -> Map.of("http-service", disabledHttp));

        assertThat(withoutLoad(withDisabled.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "TEMPLATE_DISABLED",
                        "orders-api uses disabled template HTTP Service and cannot run until it is re-enabled",
                        new Target(Kind.COMPONENT, ORDERS.toString()), null));

        ComponentTemplate enabledHttp = new ComponentTemplate("http-service", "HTTP Service",
                ComponentType.HTTP_SERVICE, true,
                new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        ScenarioValidator withEnabled = new ScenarioValidator(ContractCatalogs.standard(),
                keys -> Map.of("http-service", enabledHttp));
        assertThat(withoutLoad(withEnabled.validate(scenario))).isEmpty();
    }

    @Test
    void warnsThatAScenarioWithoutLoadReceivesNoTraffic() {
        scenario.replaceGraph(1, List.of(stateless(ORDERS)), List.of(), null, templates);

        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.WARNING, "NO_WORKLOAD",
                        "The scenario has no load, so the experiment receives no traffic", LOAD, null));
    }

    @Test
    void leavesTheLoadWarningOutOfAnEmptyScenario() {
        assertThat(validator.validate(scenario)).extracting(ValidationIssue::code).containsExactly("EMPTY_SCENARIO");
    }

    @Test
    void acceptsAConstantHttpLoadOnANodeThatOffersHttp() {
        scenario.replaceGraph(1, List.of(stateless(ORDERS)), List.of(),
                load(ORDERS, "CONSTANT_HTTP", constantHttp(10, 5, 60), 42), templates);

        assertThat(validator.validate(scenario)).isEmpty();
    }

    @Test
    void reportsLoadParametersAndSeedOutsideTheirLimitsOnTheLoad() {
        scenario.replaceGraph(1, List.of(stateless(ORDERS)), List.of(), load(ORDERS, "CONSTANT_HTTP",
                Map.of("requestsPerSecond", 0, "virtualUsers", 21, "payloadBytes", 10), -1), templates);

        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "requestsPerSecond must be between 1 and 50", LOAD, "requestsPerSecond"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "virtualUsers must be between 1 and 20", LOAD, "virtualUsers"),
                new ValidationIssue(Severity.ERROR, "MISSING_PARAMETER", "durationSeconds is required", LOAD,
                        "durationSeconds"),
                new ValidationIssue(Severity.ERROR, "UNEXPECTED_PARAMETER",
                        "CONSTANT_HTTP does not accept payloadBytes",
                        LOAD, "payloadBytes"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE", "seed must be between 0 and 2147483647",
                        LOAD, "seed"));
    }

    @Test
    void reportsALoadWithoutTargetAndKeepsItsSettings() {
        scenario.replaceGraph(1, List.of(stateless(ORDERS)), List.of(),
                load(null, "CONSTANT_HTTP", constantHttp(10, 5, 60), 42), templates);

        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "WORKLOAD_WITHOUT_TARGET", "Choose the node that receives the load",
                        LOAD, "targetKey"));
        assertThat(scenario.getWorkload()).hasValue(load(null, "CONSTANT_HTTP", constantHttp(10, 5, 60), 42));
    }

    @Test
    void reportsALoadWhoseTargetDoesNotOfferWhatTheProfileNeeds() {
        scenario.replaceGraph(1, List.of(node(CACHE, "redis", "cache", "DEFAULT", Map.of())), List.of(),
                load(CACHE, "CONSTANT_HTTP", constantHttp(10, 5, 60), 42), templates);

        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "The load CONSTANT_HTTP needs HTTP, which cache does not offer", LOAD, "targetKey"));
    }

    @Test
    void reportsAMissingOrUnknownLoadProfileWithoutJudgingItsParameters() {
        scenario.replaceGraph(1, List.of(stateless(ORDERS)), List.of(), load(ORDERS, null, Map.of(), 42), templates);

        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "MISSING_PROFILE", "The load needs a profile", LOAD, "profile"));

        scenario.replaceGraph(2, List.of(stateless(ORDERS)), List.of(),
                load(ORDERS, "UNKNOWN_LOAD", Map.of(), 42), templates);

        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "UNKNOWN_PROFILE", "There is no load profile UNKNOWN_LOAD",
                        LOAD, "profile"));
    }

    @Test
    void acceptsRepeatedReadOnADatabaseCrudServiceAndRejectsIncompatibleTargetOrDatasetSize() {
        UUID database = UUID.randomUUID();
        ComponentDraft crud = node(ORDERS, "http-service", "orders-api", "DATABASE_CRUD", httpParams(0));
        ComponentDraft pg = node(database, "postgresql", "orders-db", "DEFAULT", pgParams());
        Map<String, Integer> repeated = Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 60,
                "datasetSize", 10);

        scenario.replaceGraph(1, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "REPEATED_READ", repeated, 42), templates);
        assertThat(validator.validate(scenario)).isEmpty();

        scenario.replaceGraph(2, List.of(stateless(ORDERS)), List.of(),
                load(ORDERS, "REPEATED_READ", repeated, 42), templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "The load REPEATED_READ needs HTTP and RESOURCE_READ, which orders-api does not offer",
                        LOAD, "targetKey"));

        scenario.replaceGraph(3, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "REPEATED_READ",
                        Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 60, "datasetSize", 0),
                        42),
                templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "datasetSize must be between 1 and 1000", LOAD, "datasetSize"));

        scenario.replaceGraph(4, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "REPEATED_READ",
                        Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 60, "datasetSize", 1001),
                        42),
                templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "datasetSize must be between 1 and 1000", LOAD, "datasetSize"));
    }

    @Test
    void acceptsWeightedCrudWithValidWeightsAndRejectsBadSumsOrIncompatibleTargets() {
        UUID database = UUID.randomUUID();
        ComponentDraft crud = node(ORDERS, "http-service", "orders-api", "DATABASE_CRUD", httpParams(0));
        ComponentDraft pg = node(database, "postgresql", "orders-db", "DEFAULT", pgParams());
        Map<String, Integer> valid = Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 60,
                "datasetSize", 10, "readWeight", 60, "createWeight", 20, "updateWeight", 20);

        scenario.replaceGraph(1, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "WEIGHTED_CRUD", valid, 42), templates);
        assertThat(validator.validate(scenario)).isEmpty();

        // Boundary 100/0/0 is valid.
        scenario.replaceGraph(2, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "WEIGHTED_CRUD", Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30,
                        "datasetSize", 10, "readWeight", 0, "createWeight", 100, "updateWeight", 0), 42),
                templates);
        assertThat(validator.validate(scenario)).isEmpty();

        // Weights that do not sum to 100 report WEIGHTS_MUST_SUM_100 without pinning a single field.
        scenario.replaceGraph(3, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "WEIGHTED_CRUD", Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 60,
                        "datasetSize", 10, "readWeight", 50, "createWeight", 20, "updateWeight", 20), 42),
                templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "WEIGHTS_MUST_SUM_100",
                        "readWeight, createWeight and updateWeight must sum to 100 (got 90)", LOAD, null));

        // When a weight is out of range, only PARAMETER_OUT_OF_RANGE is reported (no redundant sum violation).
        scenario.replaceGraph(4, List.of(crud, pg), List.of(new Connection(ORDERS, "database", database)),
                load(ORDERS, "WEIGHTED_CRUD", Map.of("requestsPerSecond", 10, "virtualUsers", 4, "durationSeconds", 60,
                        "datasetSize", 10, "readWeight", 101, "createWeight", 0, "updateWeight", 0), 42),
                templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "readWeight must be between 0 and 100", LOAD, "readWeight"));

        // Incompatible target (STATELESS lacks RESOURCE_READ and RESOURCE_WRITE).
        scenario.replaceGraph(5, List.of(stateless(ORDERS)), List.of(),
                load(ORDERS, "WEIGHTED_CRUD", valid, 42), templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "The load WEIGHTED_CRUD needs HTTP and RESOURCE_READ and RESOURCE_WRITE, which orders-api does not offer",
                        LOAD, "targetKey"));
    }

    @Test
    void acceptsTaskProducerOnlyOnQueueProducerAndRejectsBrokerWorkerOrOtherHttpTargets() {
        ComponentDraft producer = node(PRODUCER, "http-service", "tasks-api", "QUEUE_PRODUCER", httpParams(0));
        ComponentDraft broker = node(BROKER, "rabbitmq", "tasks-broker", "DEFAULT", Map.of());
        ComponentDraft worker = node(WORKER, "worker", "tasks-worker", "CONSUMER", workerParams());
        Map<String, Integer> valid = constantHttp(5, 2, 60);

        // QUEUE_PRODUCER -> RabbitMQ without Worker allows TASK_PRODUCER and only emits NO_CONSUMER warning.
        scenario.replaceGraph(1, List.of(producer, broker), List.of(new Connection(PRODUCER, "queue", BROKER)),
                load(PRODUCER, "TASK_PRODUCER", valid, 42), templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.WARNING, "NO_CONSUMER",
                        "Tasks published to tasks-broker accumulate because no Worker consumes them",
                        new Target(Kind.COMPONENT, BROKER.toString()), null));

        // Adding a consuming Worker clears the NO_CONSUMER warning.
        scenario.replaceGraph(2, List.of(producer, broker, worker),
                List.of(new Connection(PRODUCER, "queue", BROKER), new Connection(WORKER, "queue", BROKER)),
                load(PRODUCER, "TASK_PRODUCER", valid, 42), templates);
        assertThat(validator.validate(scenario)).isEmpty();

        // RabbitMQ cannot be a TASK_PRODUCER target.
        scenario.replaceGraph(3, List.of(producer, broker, worker),
                List.of(new Connection(PRODUCER, "queue", BROKER), new Connection(WORKER, "queue", BROKER)),
                load(BROKER, "TASK_PRODUCER", valid, 42), templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "The load TASK_PRODUCER needs HTTP and TASK_CREATE, which tasks-broker does not offer",
                        LOAD, "targetKey"));

        // Worker cannot be a TASK_PRODUCER target.
        scenario.replaceGraph(4, List.of(producer, broker, worker),
                List.of(new Connection(PRODUCER, "queue", BROKER), new Connection(WORKER, "queue", BROKER)),
                load(WORKER, "TASK_PRODUCER", valid, 42), templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "The load TASK_PRODUCER needs HTTP and TASK_CREATE, which tasks-worker does not offer",
                        LOAD, "targetKey"));

        // Non-QUEUE_PRODUCER HTTP profiles cannot be a TASK_PRODUCER target.
        scenario.replaceGraph(5, List.of(stateless(ORDERS)), List.of(),
                load(ORDERS, "TASK_PRODUCER", valid, 42), templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "The load TASK_PRODUCER needs HTTP and TASK_CREATE, which orders-api does not offer",
                        LOAD, "targetKey"));

        // Parameter bounds and unexpected fields are enforced by the TASK_PRODUCER contract.
        scenario.replaceGraph(6, List.of(producer, broker, worker),
                List.of(new Connection(PRODUCER, "queue", BROKER), new Connection(WORKER, "queue", BROKER)),
                load(PRODUCER, "TASK_PRODUCER",
                        Map.of("requestsPerSecond", 51, "virtualUsers", 0, "durationSeconds", 9, "datasetSize", 10),
                        42),
                templates);
        assertThat(validator.validate(scenario)).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "requestsPerSecond must be between 1 and 50", LOAD, "requestsPerSecond"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "virtualUsers must be between 1 and 20", LOAD, "virtualUsers"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "durationSeconds must be between 10 and 600", LOAD, "durationSeconds"),
                new ValidationIssue(Severity.ERROR, "UNEXPECTED_PARAMETER",
                        "TASK_PRODUCER does not accept datasetSize", LOAD, "datasetSize"));
    }

    @Test
    void validatesWorkerConsumerParametersAndBounds() {
        scenario.replaceGraph(1, List.of(
                node(WORKER, "worker", "tasks-worker", "CONSUMER",
                        Map.of("processingMs", -1, "concurrency", 21, "failurePercent", 101, "maxAttempts", 6)),
                node(BROKER, "rabbitmq", "tasks-broker", "DEFAULT", Map.of())),
                List.of(new Connection(WORKER, "queue", BROKER)), null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "processingMs must be between 0 and 5000",
                        new Target(Kind.COMPONENT, WORKER.toString()), "processingMs"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "concurrency must be between 1 and 20",
                        new Target(Kind.COMPONENT, WORKER.toString()), "concurrency"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "failurePercent must be between 0 and 100",
                        new Target(Kind.COMPONENT, WORKER.toString()), "failurePercent"),
                new ValidationIssue(Severity.ERROR, "PARAMETER_OUT_OF_RANGE",
                        "maxAttempts must be between 1 and 5",
                        new Target(Kind.COMPONENT, WORKER.toString()), "maxAttempts"));
    }

    @Test
    void enforcesSingleOptionalResultDestinationForWorkerAcrossPostgresqlAndRedis() {
        UUID secondDb = UUID.randomUUID();
        UUID secondCache = UUID.randomUUID();
        ComponentDraft worker = node(WORKER, "worker", "tasks-worker", "CONSUMER", workerParams());
        ComponentDraft broker = node(BROKER, "rabbitmq", "tasks-broker", "DEFAULT", Map.of());
        ComponentDraft db1 = node(DATABASE, "postgresql", "results-db-1", "DEFAULT", pgParams());
        ComponentDraft db2 = node(secondDb, "postgresql", "results-db-2", "DEFAULT", pgParams());
        ComponentDraft cache1 = node(CACHE, "redis", "results-cache-1", "DEFAULT", Map.of());
        ComponentDraft cache2 = node(secondCache, "redis", "results-cache-2", "DEFAULT", Map.of());

        // Optional result omitted is valid.
        scenario.replaceGraph(1, List.of(worker, broker),
                List.of(new Connection(WORKER, "queue", BROKER)), null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).isEmpty();

        // Single PostgreSQL destination is valid.
        scenario.replaceGraph(2, List.of(worker, broker, db1),
                List.of(new Connection(WORKER, "queue", BROKER), new Connection(WORKER, "result", DATABASE)),
                null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).isEmpty();

        // Single Redis destination is valid.
        scenario.replaceGraph(3, List.of(worker, broker, cache1),
                List.of(new Connection(WORKER, "queue", BROKER), new Connection(WORKER, "result", CACHE)),
                null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).isEmpty();

        // Two PostgreSQL destinations fail cardinality.
        scenario.replaceGraph(4, List.of(worker, broker, db1, db2),
                List.of(new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE),
                        new Connection(WORKER, "result", secondDb)),
                null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "TOO_MANY_CONNECTIONS",
                        "tasks-worker accepts at most 1 connection on port result",
                        new Target(Kind.COMPONENT, WORKER.toString()), "result"));

        // Two Redis destinations fail cardinality.
        scenario.replaceGraph(5, List.of(worker, broker, cache1, cache2),
                List.of(new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", CACHE),
                        new Connection(WORKER, "result", secondCache)),
                null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "TOO_MANY_CONNECTIONS",
                        "tasks-worker accepts at most 1 connection on port result",
                        new Target(Kind.COMPONENT, WORKER.toString()), "result"));

        // PostgreSQL + Redis together fail cardinality.
        scenario.replaceGraph(6, List.of(worker, broker, db1, cache1),
                List.of(new Connection(WORKER, "queue", BROKER),
                        new Connection(WORKER, "result", DATABASE),
                        new Connection(WORKER, "result", CACHE)),
                null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "TOO_MANY_CONNECTIONS",
                        "tasks-worker accepts at most 1 connection on port result",
                        new Target(Kind.COMPONENT, WORKER.toString()), "result"));

        // Incompatible destination (RabbitMQ lacks SQL_DATABASE and KEY_VALUE) fails capability check.
        scenario.replaceGraph(7, List.of(worker, broker),
                List.of(new Connection(WORKER, "queue", BROKER), new Connection(WORKER, "result", BROKER)),
                null, templates);
        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(
                new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                        "Port result of tasks-worker needs SQL_DATABASE or KEY_VALUE, which tasks-broker does not offer",
                        new Target(Kind.CONNECTION, WORKER + ":result:" + BROKER), "result"));
    }

    @Test
    void computesLoadBalancerCapabilitiesAsHttpPlusIntersectionOfBackends() {
        ComponentDraft lb = loadBalancer(BALANCER, "edge-lb", "ROUND_ROBIN");
        ComponentDraft cacheApi1 = node(ORDERS, "http-service", "api-1", "CACHE_ASIDE", cacheAsideParams());
        ComponentDraft cacheApi2 = node(BACKEND_TWO, "http-service", "api-2", "CACHE_ASIDE", cacheAsideParams());
        ComponentDraft db = node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams());
        ComponentDraft cache = node(CACHE, "redis", "orders-cache", "DEFAULT", Map.of());
        Workload repeatedRead = load(BALANCER, "REPEATED_READ",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30, "datasetSize", 10), 7);
        Workload weightedCrud = load(BALANCER, "WEIGHTED_CRUD", Map.of("requestsPerSecond", 5, "virtualUsers", 2,
                "durationSeconds", 30, "datasetSize", 10, "readWeight", 60, "createWeight", 20, "updateWeight", 20), 7);

        // Two CACHE_ASIDE backends -> LB offers HTTP + RESOURCE_READ + RESOURCE_WRITE.
        scenario.replaceGraph(1, List.of(lb, cacheApi1, cacheApi2, db, cache), List.of(
                new Connection(BALANCER, "backends", ORDERS),
                new Connection(BALANCER, "backends", BACKEND_TWO),
                new Connection(ORDERS, "database", DATABASE),
                new Connection(ORDERS, "cache", CACHE),
                new Connection(BACKEND_TWO, "database", DATABASE),
                new Connection(BACKEND_TWO, "cache", CACHE)), repeatedRead, templates);
        assertThat(validator.validate(scenario)).isEmpty();

        scenario.replaceGraph(2, List.of(lb, cacheApi1, cacheApi2, db, cache), List.of(
                new Connection(BALANCER, "backends", ORDERS),
                new Connection(BALANCER, "backends", BACKEND_TWO),
                new Connection(ORDERS, "database", DATABASE),
                new Connection(ORDERS, "cache", CACHE),
                new Connection(BACKEND_TWO, "database", DATABASE),
                new Connection(BACKEND_TWO, "cache", CACHE)), weightedCrud, templates);
        assertThat(validator.validate(scenario)).isEmpty();

        // Mixed CACHE_ASIDE + STATELESS -> intersection is only HTTP; REPEATED_READ fails.
        ComponentDraft stateless2 = node(BACKEND_TWO, "http-service", "api-2", "STATELESS", httpParams(0));
        scenario.replaceGraph(3, List.of(lb, cacheApi1, stateless2, db, cache), List.of(
                new Connection(BALANCER, "backends", ORDERS),
                new Connection(BALANCER, "backends", BACKEND_TWO),
                new Connection(ORDERS, "database", DATABASE),
                new Connection(ORDERS, "cache", CACHE)), repeatedRead, templates);
        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.ERROR,
                "CAPABILITY_MISMATCH",
                "The load REPEATED_READ needs HTTP and RESOURCE_READ, which edge-lb does not offer",
                LOAD, "targetKey"));

        // Two QUEUE_PRODUCER backends -> LB offers HTTP + TASK_CREATE; TASK_PRODUCER succeeds.
        ComponentDraft prod1 = node(ORDERS, "http-service", "prod-1", "QUEUE_PRODUCER", httpParams(0));
        ComponentDraft prod2 = node(BACKEND_TWO, "http-service", "prod-2", "QUEUE_PRODUCER", httpParams(0));
        ComponentDraft broker = node(BROKER, "rabbitmq", "tasks-broker", "DEFAULT", Map.of());
        ComponentDraft worker = node(WORKER, "worker", "tasks-worker", "CONSUMER", workerParams());
        Workload taskLoad = load(BALANCER, "TASK_PRODUCER", constantHttp(5, 2, 30), 7);
        scenario.replaceGraph(4, List.of(lb, prod1, prod2, broker, worker), List.of(
                new Connection(BALANCER, "backends", ORDERS),
                new Connection(BALANCER, "backends", BACKEND_TWO),
                new Connection(ORDERS, "queue", BROKER),
                new Connection(BACKEND_TWO, "queue", BROKER),
                new Connection(WORKER, "queue", BROKER)), taskLoad, templates);
        assertThat(validator.validate(scenario)).isEmpty();
    }

    @Test
    void enforcesLoadBalancerCardinalityCyclesNonHttpAndUnknownBackends() {
        ComponentDraft lb = loadBalancer(BALANCER, "edge-lb", "ROUND_ROBIN");
        Workload constantLoad = load(BALANCER, "CONSTANT_HTTP", constantHttp(5, 2, 30), 7);
        Workload repeatedRead = load(BALANCER, "REPEATED_READ",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30, "datasetSize", 10), 7);

        // Zero backends: MISSING_CONNECTION, still offers HTTP so CONSTANT_HTTP does not add a misleading error.
        scenario.replaceGraph(1, List.of(lb), List.of(), constantLoad, templates);
        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.ERROR,
                "MISSING_CONNECTION", "edge-lb needs at least 1 connection on port backends",
                new Target(Kind.COMPONENT, BALANCER.toString()), "backends"));

        // 11 backends exceed the maximum of 10, while 12 nodes still fit the quota.
        java.util.List<ComponentDraft> tooManyNodes = new java.util.ArrayList<>();
        java.util.List<Connection> tooManyConnections = new java.util.ArrayList<>();
        tooManyNodes.add(lb);
        for (int i = 0; i < 11; i++) {
            UUID id = UUID.randomUUID();
            tooManyNodes.add(node(id, "http-service", "api-" + i, "STATELESS", httpParams(0)));
            tooManyConnections.add(new Connection(BALANCER, "backends", id));
        }
        scenario.replaceGraph(2, tooManyNodes, tooManyConnections, constantLoad, templates);
        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.ERROR,
                "TOO_MANY_CONNECTIONS", "edge-lb accepts at most 10 connection on port backends",
                new Target(Kind.COMPONENT, BALANCER.toString()), "backends"));

        // Non-HTTP backend (PostgreSQL) reports CAPABILITY_MISMATCH and never leaks SQL_DATABASE through LB.
        ComponentDraft db = node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams());
        ComponentDraft crud = node(ORDERS, "http-service", "crud-api", "DATABASE_CRUD", httpParams(0));
        scenario.replaceGraph(3, List.of(lb, db, crud), List.of(
                new Connection(BALANCER, "backends", DATABASE),
                new Connection(ORDERS, "database", BALANCER)), null, templates);
        assertThat(withoutLoad(validator.validate(scenario)))
                .extracting(ValidationIssue::severity, ValidationIssue::code)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple(Severity.WARNING, "SINGLE_BACKEND"),
                        org.assertj.core.groups.Tuple.tuple(Severity.ERROR, "CAPABILITY_MISMATCH"),
                        org.assertj.core.groups.Tuple.tuple(Severity.ERROR, "CAPABILITY_MISMATCH"));

        // Unknown backend profile returns null from offeredCapabilities so workload gets no misleading mismatch.
        ComponentDraft unknownBackend = node(ORDERS, "http-service", "broken-api", "NON_EXISTENT", Map.of());
        scenario.replaceGraph(4, List.of(lb, unknownBackend), List.of(new Connection(BALANCER, "backends", ORDERS)),
                repeatedRead, templates);
        assertThat(validator.validate(scenario))
                .extracting(ValidationIssue::severity, ValidationIssue::code)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple(Severity.WARNING, "SINGLE_BACKEND"),
                        org.assertj.core.groups.Tuple.tuple(Severity.ERROR, "UNKNOWN_PROFILE"));

        // Cycle through Load Balancer (LB -> DOWNSTREAM_HTTP -> LB) is rejected cleanly without infinite recursion.
        ComponentDraft downstream = node(GATEWAY, "http-service", "gateway-api", "DOWNSTREAM_HTTP", downstreamParams());
        scenario.replaceGraph(5, List.of(lb, downstream), List.of(
                new Connection(BALANCER, "backends", GATEWAY),
                new Connection(GATEWAY, "downstream", BALANCER)), constantLoad, templates);
        assertThat(validator.validate(scenario))
                .extracting(ValidationIssue::severity, ValidationIssue::code)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple(Severity.WARNING, "SINGLE_BACKEND"),
                        org.assertj.core.groups.Tuple.tuple(Severity.ERROR, "DEPENDENCY_CYCLE"));
    }

    @Test
    void warnsOnSingleBackendLoadBalancerWithoutBlockingRun() {
        ComponentDraft lb = loadBalancer(BALANCER, "edge-lb", "ROUND_ROBIN");
        ComponentDraft api = stateless(ORDERS);
        Workload load = load(BALANCER, "CONSTANT_HTTP", constantHttp(5, 2, 30), 7);
        scenario.replaceGraph(1, List.of(lb, api), List.of(new Connection(BALANCER, "backends", ORDERS)), load,
                templates);

        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.WARNING,
                "SINGLE_BACKEND",
                "edge-lb has only one backend on port backends, so traffic is not distributed and there is no failover",
                new Target(Kind.COMPONENT, BALANCER.toString()), "backends"));
    }

    @Test
    void forwardsCapabilitiesThroughDownstreamHttpAndStackedGatewaysWithLoadBalancers() {
        ComponentDraft gateway = node(GATEWAY, "http-service", "gateway-api", "DOWNSTREAM_HTTP", downstreamParams());
        ComponentDraft lb = loadBalancer(BALANCER, "edge-lb", "ROUND_ROBIN");
        ComponentDraft api1 = node(ORDERS, "http-service", "api-1", "CACHE_ASIDE", cacheAsideParams());
        ComponentDraft api2 = node(BACKEND_TWO, "http-service", "api-2", "CACHE_ASIDE", cacheAsideParams());
        ComponentDraft db = node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams());
        ComponentDraft cache = node(CACHE, "redis", "orders-cache", "DEFAULT", Map.of());
        Workload weightedCrud = load(GATEWAY, "WEIGHTED_CRUD", Map.of("requestsPerSecond", 5, "virtualUsers", 2,
                "durationSeconds", 30, "datasetSize", 10, "readWeight", 60, "createWeight", 20, "updateWeight", 20), 7);

        // Gateway -> LB -> 2x CACHE_ASIDE
        scenario.replaceGraph(1, List.of(gateway, lb, api1, api2, db, cache), List.of(
                new Connection(GATEWAY, "downstream", BALANCER),
                new Connection(BALANCER, "backends", ORDERS),
                new Connection(BALANCER, "backends", BACKEND_TWO),
                new Connection(ORDERS, "database", DATABASE),
                new Connection(ORDERS, "cache", CACHE),
                new Connection(BACKEND_TWO, "database", DATABASE),
                new Connection(BACKEND_TWO, "cache", CACHE)), weightedCrud, templates);
        assertThat(validator.validate(scenario)).isEmpty();

        ComponentDraft producer = node(PRODUCER, "http-service", "tasks-api", "QUEUE_PRODUCER", httpParams(0));
        ComponentDraft broker = node(BROKER, "rabbitmq", "tasks-broker", "DEFAULT", Map.of());
        ComponentDraft worker = node(WORKER, "worker", "tasks-worker", "CONSUMER", workerParams());
        Workload taskLoad = load(GATEWAY, "TASK_PRODUCER", constantHttp(5, 2, 30), 7);
        scenario.replaceGraph(2, List.of(gateway, producer, broker, worker), List.of(
                new Connection(GATEWAY, "downstream", PRODUCER),
                new Connection(PRODUCER, "queue", BROKER),
                new Connection(WORKER, "queue", BROKER)), taskLoad, templates);
        assertThat(validator.validate(scenario)).isEmpty();
    }

    @Test
    void rejectsLoadsThatTheForwardedDownstreamCannotServe() {
        ComponentDraft gateway = node(GATEWAY, "http-service", "gateway-api", "DOWNSTREAM_HTTP", downstreamParams());
        Map<String, Integer> repeated = Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30,
                "datasetSize", 10);
        Map<String, Integer> weighted = Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30,
                "datasetSize", 10, "readWeight", 60, "createWeight", 20, "updateWeight", 20);

        scenario.replaceGraph(1, List.of(gateway, stateless(ORDERS)),
                List.of(new Connection(GATEWAY, "downstream", ORDERS)),
                load(GATEWAY, "REPEATED_READ", repeated, 7), templates);
        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.ERROR,
                "CAPABILITY_MISMATCH",
                "The load REPEATED_READ needs HTTP and RESOURCE_READ, which gateway-api does not offer", LOAD,
                "targetKey"));

        ComponentDraft producer = node(PRODUCER, "http-service", "tasks-api", "QUEUE_PRODUCER", httpParams(0));
        ComponentDraft broker = node(BROKER, "rabbitmq", "tasks-broker", "DEFAULT", Map.of());
        ComponentDraft worker = node(WORKER, "worker", "tasks-worker", "CONSUMER", workerParams());
        scenario.replaceGraph(2, List.of(gateway, producer, broker, worker), List.of(
                new Connection(GATEWAY, "downstream", PRODUCER),
                new Connection(PRODUCER, "queue", BROKER),
                new Connection(WORKER, "queue", BROKER)), load(GATEWAY, "WEIGHTED_CRUD", weighted, 7), templates);
        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.ERROR,
                "CAPABILITY_MISMATCH",
                "The load WEIGHTED_CRUD needs HTTP and RESOURCE_READ and RESOURCE_WRITE, which gateway-api does not offer",
                LOAD, "targetKey"));

        // LB -> {gateway -> CACHE_ASIDE, STATELESS} offers only what both share.
        ComponentDraft lb = loadBalancer(BALANCER, "edge-lb", "ROUND_ROBIN");
        ComponentDraft cacheAside = node(ORDERS, "http-service", "api-1", "CACHE_ASIDE", cacheAsideParams());
        ComponentDraft db = node(DATABASE, "postgresql", "orders-db", "DEFAULT", pgParams());
        ComponentDraft cache = node(CACHE, "redis", "orders-cache", "DEFAULT", Map.of());
        scenario.replaceGraph(3, List.of(lb, gateway, cacheAside, db, cache, stateless(BACKEND_TWO)), List.of(
                new Connection(BALANCER, "backends", GATEWAY),
                new Connection(BALANCER, "backends", BACKEND_TWO),
                new Connection(GATEWAY, "downstream", ORDERS),
                new Connection(ORDERS, "database", DATABASE),
                new Connection(ORDERS, "cache", CACHE)), load(BALANCER, "REPEATED_READ", repeated, 7), templates);
        assertThat(validator.validate(scenario)).containsExactly(new ValidationIssue(Severity.ERROR,
                "CAPABILITY_MISMATCH",
                "The load REPEATED_READ needs HTTP and RESOURCE_READ, which edge-lb does not offer", LOAD,
                "targetKey"));
    }

    @Test
    void enforcesScenarioComponentQuotaAsAnErrorWhileKeepingTheDraft() {
        java.util.List<ComponentDraft> thirteenNodes = new java.util.ArrayList<>();
        for (int i = 0; i < ScenarioValidator.DEFAULT_MAX_COMPONENTS + 1; i++) {
            thirteenNodes.add(node(UUID.randomUUID(), "http-service", "api-" + i, "STATELESS", httpParams(0)));
        }
        scenario.replaceGraph(1, thirteenNodes, List.of(), null, templates);

        assertThat(withoutLoad(validator.validate(scenario))).containsExactly(new ValidationIssue(
                Severity.ERROR, "SCENARIO_COMPONENT_LIMIT_EXCEEDED",
                "A runnable scenario can have at most 12 components (this scenario has 13)",
                new Target(Kind.SCENARIO, null), null));
    }

    // Written by hand: deriving it from ContractCatalog would hide catalog mistakes.
    @Test
    void enforcesTheCompleteSixTypePortCapabilityMatrixIndependently() {
        record TargetSpec(String template, String profile, Map<String, Integer> params, String key) {
        }
        List<TargetSpec> targets = List.of(
                new TargetSpec("http-service", "STATELESS", httpParams(0), "HTTP:STATELESS"),
                new TargetSpec("http-service", "DATABASE_CRUD", httpParams(0), "HTTP:DATABASE_CRUD"),
                new TargetSpec("http-service", "CACHE_ASIDE", cacheAsideParams(), "HTTP:CACHE_ASIDE"),
                new TargetSpec("http-service", "QUEUE_PRODUCER", httpParams(0), "HTTP:QUEUE_PRODUCER"),
                new TargetSpec("http-service", "DOWNSTREAM_HTTP", downstreamParams(), "HTTP:DOWNSTREAM_HTTP"),
                new TargetSpec("worker", "CONSUMER", workerParams(), "WORKER:CONSUMER"),
                new TargetSpec("postgresql", "DEFAULT", pgParams(), "POSTGRESQL:DEFAULT"),
                new TargetSpec("redis", "DEFAULT", Map.of(), "REDIS:DEFAULT"),
                new TargetSpec("rabbitmq", "DEFAULT", Map.of(), "RABBITMQ:DEFAULT"),
                new TargetSpec("load-balancer", "ROUND_ROBIN",
                        Map.of("healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2),
                        "LB:ROUND_ROBIN"));

        Map<String, java.util.Set<String>> expectedAccepted = Map.of(
                "DATABASE_CRUD.database", java.util.Set.of("POSTGRESQL:DEFAULT"),
                "CACHE_ASIDE.cache", java.util.Set.of("REDIS:DEFAULT"),
                "CACHE_ASIDE.database", java.util.Set.of("POSTGRESQL:DEFAULT"),
                "QUEUE_PRODUCER.queue", java.util.Set.of("RABBITMQ:DEFAULT"),
                "DOWNSTREAM_HTTP.downstream", java.util.Set.of(
                        "HTTP:STATELESS", "HTTP:DATABASE_CRUD", "HTTP:CACHE_ASIDE", "HTTP:QUEUE_PRODUCER",
                        "HTTP:DOWNSTREAM_HTTP", "LB:ROUND_ROBIN"),
                "WORKER.queue", java.util.Set.of("RABBITMQ:DEFAULT"),
                "WORKER.result", java.util.Set.of("POSTGRESQL:DEFAULT", "REDIS:DEFAULT"),
                "ROUND_ROBIN.backends", java.util.Set.of(
                        "HTTP:STATELESS", "HTTP:DATABASE_CRUD", "HTTP:CACHE_ASIDE", "HTTP:QUEUE_PRODUCER",
                        "HTTP:DOWNSTREAM_HTTP", "LB:ROUND_ROBIN"));

        record SourceSpec(String template, String profile, Map<String, Integer> params, String port, String matrixKey) {
        }
        List<SourceSpec> sources = List.of(
                new SourceSpec("http-service", "DATABASE_CRUD", httpParams(0), "database", "DATABASE_CRUD.database"),
                new SourceSpec("http-service", "CACHE_ASIDE", cacheAsideParams(), "cache", "CACHE_ASIDE.cache"),
                new SourceSpec("http-service", "CACHE_ASIDE", cacheAsideParams(), "database", "CACHE_ASIDE.database"),
                new SourceSpec("http-service", "QUEUE_PRODUCER", httpParams(0), "queue", "QUEUE_PRODUCER.queue"),
                new SourceSpec("http-service", "DOWNSTREAM_HTTP", downstreamParams(), "downstream",
                        "DOWNSTREAM_HTTP.downstream"),
                new SourceSpec("worker", "CONSUMER", workerParams(), "queue", "WORKER.queue"),
                new SourceSpec("worker", "CONSUMER", workerParams(), "result", "WORKER.result"),
                new SourceSpec("load-balancer", "ROUND_ROBIN",
                        Map.of("healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2),
                        "backends", "ROUND_ROBIN.backends"));

        int rev = 1;
        for (SourceSpec source : sources) {
            for (TargetSpec target : targets) {
                UUID sourceId = UUID.randomUUID();
                UUID targetId = UUID.randomUUID();
                scenario.replaceGraph(rev++, List.of(
                        node(sourceId, source.template(), "src", source.profile(), source.params()),
                        node(targetId, target.template(), "dst", target.profile(), target.params())),
                        List.of(new Connection(sourceId, source.port(), targetId)), null, templates);
                boolean mismatch = validator.validate(scenario).stream()
                        .anyMatch(issue -> "CAPABILITY_MISMATCH".equals(issue.code())
                                && issue.target().kind() == Kind.CONNECTION);
                boolean shouldAccept = expectedAccepted.get(source.matrixKey()).contains(target.key());
                assertThat(mismatch)
                        .as("%s -> %s should %s", source.matrixKey(), target.key(), shouldAccept ? "accept" : "reject")
                        .isEqualTo(!shouldAccept);
            }
        }
    }

    @Test
    void memoizesLayeredLoadBalancerDagWithoutExponentialBlowup() {
        // 15 layers of 2 LBs each (30 LBs + 2 leaf DATABASE_CRUD + 1 DB = 33 nodes, ~60 edges).
        // Without memoization this triggers > 2^15 recursive lookups per check; with memoization it is linear.
        ScenarioValidator highQuotaValidator = new ScenarioValidator(ContractCatalogs.standard(), keys -> Map.of(), 50);
        java.util.List<ComponentDraft> nodes = new java.util.ArrayList<>();
        java.util.List<Connection> connections = new java.util.ArrayList<>();
        UUID dbId = UUID.randomUUID();
        UUID leaf1 = UUID.randomUUID();
        UUID leaf2 = UUID.randomUUID();
        nodes.add(node(dbId, "postgresql", "shared-db", "DEFAULT", pgParams()));
        nodes.add(node(leaf1, "http-service", "leaf-1", "DATABASE_CRUD", httpParams(0)));
        nodes.add(node(leaf2, "http-service", "leaf-2", "DATABASE_CRUD", httpParams(0)));
        connections.add(new Connection(leaf1, "database", dbId));
        connections.add(new Connection(leaf2, "database", dbId));
        UUID prevLeft = leaf1;
        UUID prevRight = leaf2;
        for (int layer = 0; layer < 15; layer++) {
            UUID left = UUID.randomUUID();
            UUID right = UUID.randomUUID();
            nodes.add(loadBalancer(left, "lb-" + layer + "-a", "ROUND_ROBIN"));
            nodes.add(loadBalancer(right, "lb-" + layer + "-b", "LEAST_CONNECTIONS"));
            connections.add(new Connection(left, "backends", prevLeft));
            connections.add(new Connection(left, "backends", prevRight));
            connections.add(new Connection(right, "backends", prevLeft));
            connections.add(new Connection(right, "backends", prevRight));
            prevLeft = left;
            prevRight = right;
        }
        Workload repeatedRead = load(prevLeft, "REPEATED_READ",
                Map.of("requestsPerSecond", 5, "virtualUsers", 2, "durationSeconds", 30, "datasetSize", 10), 7);
        scenario.replaceGraph(1, nodes, connections, repeatedRead, templates);

        assertThat(highQuotaValidator.validate(scenario)).isEmpty();
    }

    private static ComponentDraft loadBalancer(UUID key, String name, String profile) {
        return node(key, "load-balancer", name, profile,
                Map.of("healthCheckIntervalMs", 2000, "unhealthyThreshold", 2, "healthyThreshold", 2));
    }

    // The graph tests leave the load out; the load tests check its issues.
    private static List<ValidationIssue> withoutLoad(List<ValidationIssue> issues) {
        return issues.stream().filter(issue -> issue.target().kind() != Kind.WORKLOAD).toList();
    }

    private static Map<String, Integer> httpParams(int responseDelayMs) {
        return Map.of("responseDelayMs", responseDelayMs, "responseJitterMs", 0, "maxConcurrentRequests", 20,
                "errorRatePercent", 0);
    }

    private static Map<String, Integer> cacheAsideParams() {
        return Map.of("responseDelayMs", 0, "responseJitterMs", 0, "maxConcurrentRequests", 20, "errorRatePercent", 0,
                "cacheTtlSeconds", 60);
    }

    private static Map<String, Integer> downstreamParams() {
        return Map.of("responseDelayMs", 0, "responseJitterMs", 0, "maxConcurrentRequests", 20, "errorRatePercent", 0,
                "downstreamTimeoutMs", 3000);
    }

    private static Map<String, Integer> pgParams() {
        return Map.of("queryDelayMs", 0);
    }

    private static Map<String, Integer> workerParams() {
        return Map.of("processingMs", 100, "concurrency", 1, "failurePercent", 0, "maxAttempts", 3);
    }

    private static ComponentTypeDefinition definition(TemplateContract contract) {
        return new ComponentTypeDefinition() {
            @Override
            public ComponentType type() {
                return contract.type();
            }

            @Override
            public TemplateContract contract() {
                return contract;
            }
        };
    }

    private static ComponentDraft stateless(UUID key) {
        return node(key, "http-service", "orders-api", "STATELESS", httpParams(0));
    }

    private static Workload load(UUID target, String profile, Map<String, Integer> parameters, int seed) {
        return new Workload(target, profile, parameters, seed);
    }

    private static Map<String, Integer> constantHttp(int requestsPerSecond, int virtualUsers, int durationSeconds) {
        return Map.of("requestsPerSecond", requestsPerSecond, "virtualUsers", virtualUsers, "durationSeconds",
                durationSeconds);
    }

    private static ComponentDraft node(UUID key, String template, String name, String profile,
            Map<String, Integer> parameters) {
        return new ComponentDraft(key, template, name, 0, 0, new ComponentConfiguration(profile, parameters));
    }
}
