package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.catalog.application.HttpServiceDefinition;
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
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.catalog.domain.WorkloadProfileDefinition;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class PublicGraphProjectorTests {

    private final PublicGraphProjector projector = new PublicGraphProjector(ContractCatalogs.standard());

    @Test
    void projectsCompleteGraphAndRedactsUnrecognizedComponentAndWorkloadParameters() {
        UUID apiKey = UUID.randomUUID();
        UUID cacheKey = UUID.randomUUID();
        Scenario scenario = newScenario();
        scenario.replaceGraph(
                1,
                List.of(
                        new ComponentDraft(
                                apiKey,
                                "http-service",
                                "orders-api",
                                120.5,
                                80.0,
                                new ComponentConfiguration(
                                        "CACHE_ASIDE",
                                        Map.of(
                                                "responseDelayMs", 40,
                                                "password", 999,
                                                "connectionString", 123,
                                                "dockerCommand", 7))),
                        new ComponentDraft(
                                cacheKey,
                                "redis",
                                "orders-cache",
                                420.0,
                                80.0,
                                new ComponentConfiguration("DEFAULT", Map.of("internalSecret", 42)))),
                List.of(new Connection(apiKey, "cache", cacheKey)),
                new Workload(
                        apiKey,
                        "CONSTANT_HTTP",
                        Map.of(
                                "requestsPerSecond", 10,
                                "virtualUsers", 4,
                                "durationSeconds", 60,
                                "token", 888),
                        17,
                        -160.0,
                        300.0),
                catalogue());

        PublicScenarioGraph projected = projector.project(scenario);

        assertThat(projected.revision()).isEqualTo(2);
        assertThat(projected.components()).hasSize(2);
        assertThat(projected.components().getFirst().key()).isEqualTo(apiKey);
        assertThat(projected.components().getFirst().templateKey()).isEqualTo("http-service");
        assertThat(projected.components().getFirst().type()).isEqualTo(ComponentType.HTTP_SERVICE);
        assertThat(projected.components().getFirst().name()).isEqualTo("orders-api");
        assertThat(projected.components().getFirst().positionX()).isEqualTo(120.5);
        assertThat(projected.components().getFirst().positionY()).isEqualTo(80.0);
        assertThat(projected.components().getFirst().profile()).isEqualTo("CACHE_ASIDE");
        assertThat(projected.components().getFirst().parameters())
                .containsExactly(Map.entry("responseDelayMs", 40));
        assertThat(projected.components().getLast().profile()).isEqualTo("DEFAULT");
        assertThat(projected.components().getLast().parameters()).isEmpty();
        assertThat(projected.connections()).containsExactly(new Connection(apiKey, "cache", cacheKey));
        assertThat(projected.workload()).isNotNull();
        assertThat(projected.workload().targetKey()).isEqualTo(apiKey);
        assertThat(projected.workload().profile()).isEqualTo("CONSTANT_HTTP");
        assertThat(projected.workload().parameters())
                .containsExactly(
                        Map.entry("requestsPerSecond", 10),
                        Map.entry("virtualUsers", 4),
                        Map.entry("durationSeconds", 60));
        assertThat(projected.workload().seed()).isEqualTo(17);
        assertThat(projected.workload().positionX()).isEqualTo(-160.0);
        assertThat(projected.workload().positionY()).isEqualTo(300.0);
    }

    @Test
    void omitsUnrecognizedProfilesAndParameters() {
        UUID apiKey = UUID.randomUUID();
        Scenario scenario = newScenario();
        scenario.replaceGraph(
                1,
                List.of(new ComponentDraft(
                        apiKey,
                        "http-service",
                        "legacy-api",
                        10,
                        20,
                        new ComponentConfiguration("INTERNAL_DEBUG", Map.of("responseDelayMs", 5, "secret", 1)))),
                List.of(),
                new Workload(apiKey, "INTERNAL_LOAD", Map.of("requestsPerSecond", 5, "secret", 1), 9),
                catalogue());

        PublicScenarioGraph projected = projector.project(scenario);

        assertThat(projected.components()).singleElement().satisfies(component -> {
            assertThat(component.profile()).isNull();
            assertThat(component.parameters()).isEmpty();
        });
        assertThat(projected.workload()).isNotNull();
        assertThat(projected.workload().profile()).isNull();
        assertThat(projected.workload().parameters()).isEmpty();
        assertThat(projected.workload().seed()).isEqualTo(9);
    }

    @Test
    void exposesRecognizedFieldsFromContractExtensionsThroughTheSameProjection() {
        ComponentTypeDefinition extendedHttp = new ComponentTypeDefinition() {
            @Override
            public ComponentType type() {
                return ComponentType.HTTP_SERVICE;
            }

            @Override
            public TemplateContract contract() {
                return new TemplateContract(
                        ComponentType.HTTP_SERVICE,
                        2,
                        List.of(new ProfileContract(
                                "CUSTOM_EXTENDED",
                                List.of(
                                        new ParameterContract("responseDelayMs", "Response delay", "ms",
                                                "Fixed wait before responding.", 0, 5000, 0),
                                        new ParameterContract("maxRetries", "Max retries", null,
                                                "Maximum retry attempts.", 0, 5, 0)),
                                List.of(),
                                List.of(Capability.HTTP))));
            }
        };
        WorkloadProfileDefinition extendedWorkload = () -> new WorkloadContract(
                "CUSTOM_LOAD",
                1,
                List.of(
                        new ParameterContract("requestsPerSecond", "Requests per second", "req/s",
                                "Target request arrival rate.", 1, 50, 5),
                        new ParameterContract("batchSize", "Batch size", null,
                                "Items per batch.", 1, 25, 4)),
                List.of(Capability.HTTP),
                List.of());
        ContractCatalog extendedCatalog = new ContractCatalog(
                List.of(extendedHttp, new LoadBalancerDefinition(), new WorkerDefinition(),
                        new PostgresqlDefinition(), new RedisDefinition(), new RabbitmqDefinition()),
                List.of(extendedWorkload));
        PublicGraphProjector extendedProjector = new PublicGraphProjector(extendedCatalog);

        UUID apiKey = UUID.randomUUID();
        Scenario scenario = newScenario();
        scenario.replaceGraph(
                1,
                List.of(new ComponentDraft(
                        apiKey,
                        "http-service",
                        "orders-api",
                        0,
                        0,
                        new ComponentConfiguration(
                                "CUSTOM_EXTENDED",
                                Map.of("responseDelayMs", 25, "maxRetries", 3, "hiddenPassword", 1)))),
                List.of(),
                new Workload(
                        apiKey,
                        "CUSTOM_LOAD",
                        Map.of("requestsPerSecond", 8, "batchSize", 4, "privateToken", 2),
                        3),
                catalogue());

        PublicScenarioGraph projected = extendedProjector.project(scenario);

        assertThat(projected.components()).singleElement().satisfies(component -> {
            assertThat(component.profile()).isEqualTo("CUSTOM_EXTENDED");
            assertThat(component.parameters())
                    .containsExactly(Map.entry("responseDelayMs", 25), Map.entry("maxRetries", 3));
        });
        assertThat(projected.workload()).isNotNull();
        assertThat(projected.workload().profile()).isEqualTo("CUSTOM_LOAD");
        assertThat(projected.workload().parameters())
                .containsExactly(Map.entry("requestsPerSecond", 8), Map.entry("batchSize", 4));
    }

    private static Scenario newScenario() {
        User alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        Project project = new Project(alice, "Cache lab", "Shared topology");
        return new Scenario(project, "Cold cache", "Initial scenario");
    }

    private static Map<String, ComponentTemplate> catalogue() {
        return Map.of(
                "http-service",
                new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                "redis",
                new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of())));
    }
}
