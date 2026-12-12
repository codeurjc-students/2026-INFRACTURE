package es.codeurjc.infracture.catalog.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ContractViolation;
import es.codeurjc.infracture.catalog.domain.PortContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ContractCatalogTests {

    private final ContractCatalog catalog = ContractCatalogs.standard();

    @ParameterizedTest
    @CsvSource({ "HTTP_SERVICE, STATELESS, 2", "WORKER, CONSUMER, 3", "POSTGRESQL, DEFAULT, 2", "REDIS, DEFAULT, 1",
            "RABBITMQ, DEFAULT, 1", "LOAD_BALANCER, ROUND_ROBIN, 1", "LOAD_BALANCER, LEAST_CONNECTIONS, 1" })
    void givesEveryNodeTypeAtLeastOneProfile(ComponentType type, String profile, int version) {
        TemplateContract contract = catalog.find(type).orElseThrow();

        assertThat(contract.version()).isEqualTo(version);
        assertThat(contract.profiles()).extracting(ProfileContract::name).contains(profile);
    }

    @Test
    void givesEveryParameterHonestMetadataAndADefaultWithinBounds() {
        for (TemplateContract contract : catalog.contracts()) {
            for (ProfileContract profile : contract.profiles()) {
                assertThat(profile.parameters()).allSatisfy(parameter -> {
                    assertThat(parameter.label()).isNotBlank();
                    assertThat(parameter.description()).isNotBlank();
                    assertThat(parameter.defaultValue()).isBetween(parameter.min(), parameter.max());
                });
            }
        }
        for (WorkloadContract workload : catalog.workloads()) {
            assertThat(workload.parameters()).allSatisfy(parameter -> {
                assertThat(parameter.label()).isNotBlank();
                assertThat(parameter.description()).isNotBlank();
                assertThat(parameter.defaultValue()).isBetween(parameter.min(), parameter.max());
                assertThat(workload.initialParameters()).containsEntry(parameter.name(), parameter.defaultValue());
            });
        }
        assertThat(port(ComponentType.LOAD_BALANCER, "ROUND_ROBIN", "backends").forwardsCapabilities()).isTrue();
        assertThat(port(ComponentType.LOAD_BALANCER, "LEAST_CONNECTIONS", "backends").forwardsCapabilities()).isTrue();
        assertThat(port(ComponentType.HTTP_SERVICE, "DOWNSTREAM_HTTP", "downstream").forwardsCapabilities()).isTrue();
        assertThat(port(ComponentType.HTTP_SERVICE, "DATABASE_CRUD", "database").forwardsCapabilities()).isFalse();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "HTTP_SERVICE | STATELESS       | ''                                                | HTTP",
            "HTTP_SERVICE | DATABASE_CRUD   | database:SQL_DATABASE:1:1                         | HTTP RESOURCE_READ RESOURCE_WRITE",
            "HTTP_SERVICE | CACHE_ASIDE     | cache:KEY_VALUE:1:1 database:SQL_DATABASE:1:1     | HTTP RESOURCE_READ RESOURCE_WRITE",
            "HTTP_SERVICE | QUEUE_PRODUCER  | queue:MESSAGE_BROKER:1:1                          | HTTP TASK_CREATE",
            "HTTP_SERVICE | DOWNSTREAM_HTTP | downstream:HTTP:1:1                               | HTTP",
            "WORKER       | CONSUMER        | queue:MESSAGE_BROKER:1:1 result:SQL_DATABASE,KEY_VALUE:0:1 | ''",
            "POSTGRESQL   | DEFAULT         | ''                                                | SQL_DATABASE",
            "REDIS        | DEFAULT         | ''                                                | KEY_VALUE",
            "RABBITMQ     | DEFAULT         | ''                                                | MESSAGE_BROKER",
            "LOAD_BALANCER | ROUND_ROBIN    | backends:HTTP:1:10                                | HTTP",
            "LOAD_BALANCER | LEAST_CONNECTIONS | backends:HTTP:1:10                             | HTTP" })
    void declaresThePortsEachProfileNeedsAndTheCapabilitiesItOffers(ComponentType type, String name, String ports,
            String capabilities) {
        ProfileContract profile = catalog.find(type).orElseThrow().profile(name).orElseThrow();

        assertThat(profile.ports()).map(port -> "%s:%s:%d:%d".formatted(port.name(),
                String.join(",", port.accepts().stream().map(Capability::name).toList()), port.min(), port.max()))
                .containsExactly(ports.isEmpty() ? new String[0] : ports.split(" +"));
        assertThat(profile.ports()).allSatisfy(port -> assertThat(port.label()).isNotBlank());
        assertThat(profile.capabilities()).map(Capability::name)
                .containsExactly(capabilities.isEmpty() ? new String[0] : capabilities.split(" "));
    }

    @Test
    void labelsMessagingPortsWithTheDirectionOfTheMessages() {
        assertThat(port(ComponentType.HTTP_SERVICE, "QUEUE_PRODUCER", "queue").label()).isEqualTo("Publishes to");
        assertThat(port(ComponentType.WORKER, "CONSUMER", "queue").label()).isEqualTo("Consumes from");
        assertThat(port(ComponentType.HTTP_SERVICE, "QUEUE_PRODUCER", "queue").consumes()).isFalse();
        assertThat(port(ComponentType.WORKER, "CONSUMER", "queue").consumes()).isTrue();
    }

    @Test
    void refusesToStartWhenATypeHasTwoDefinitions() {
        assertThatThrownBy(() -> new ContractCatalog(List.of(new HttpServiceDefinition(), new HttpServiceDefinition(),
                new WorkerDefinition(), new PostgresqlDefinition(), new RedisDefinition(), new RabbitmqDefinition(),
                new LoadBalancerDefinition()),
                List.of(new ConstantHttpDefinition())))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("HTTP_SERVICE has more than one definition");
    }

    @Test
    void refusesToStartWhenATypeHasNoDefinition() {
        assertThatThrownBy(() -> new ContractCatalog(List.of(new HttpServiceDefinition(), new WorkerDefinition(),
                new PostgresqlDefinition(), new RedisDefinition(), new LoadBalancerDefinition()),
                List.of(new ConstantHttpDefinition())))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("RABBITMQ has no definition");
    }

    @Test
    void findsTheLoadProfilesRegisteredAsDefinitions() {
        assertThat(catalog.workloads()).extracting(WorkloadContract::profile)
                .containsExactly("CONSTANT_HTTP", "REPEATED_READ", "WEIGHTED_CRUD", "TASK_PRODUCER");
        assertThat(catalog.workload("CONSTANT_HTTP")).hasValueSatisfying(contract -> {
            assertThat(contract.version()).isEqualTo(1);
            assertThat(contract.requires()).containsExactly(Capability.HTTP);
            assertThat(contract.parameterSums()).isEmpty();
        });
        assertThat(catalog.workload("REPEATED_READ")).hasValueSatisfying(contract -> {
            assertThat(contract.version()).isEqualTo(2);
            assertThat(contract.requires()).containsExactly(Capability.HTTP, Capability.RESOURCE_READ);
            assertThat(contract.parameters()).extracting(p -> p.name() + ":" + p.min() + ".." + p.max())
                    .containsExactly("requestsPerSecond:1..50", "virtualUsers:1..20", "durationSeconds:10..600",
                            "datasetSize:1..1000");
            assertThat(contract.initialParameters()).containsEntry("datasetSize", 10);
            assertThat(contract.parameterSums()).isEmpty();
        });
        assertThat(catalog.workload("WEIGHTED_CRUD")).hasValueSatisfying(contract -> {
            assertThat(contract.version()).isEqualTo(2);
            assertThat(contract.requires()).containsExactly(Capability.HTTP, Capability.RESOURCE_READ,
                    Capability.RESOURCE_WRITE);
            assertThat(contract.parameters()).extracting(p -> p.name() + ":" + p.min() + ".." + p.max())
                    .containsExactly("requestsPerSecond:1..50", "virtualUsers:1..20", "durationSeconds:10..600",
                            "datasetSize:1..1000", "readWeight:0..100", "createWeight:0..100", "updateWeight:0..100");
            assertThat(contract.initialParameters())
                    .containsEntry("datasetSize", 10)
                    .containsEntry("readWeight", 60)
                    .containsEntry("createWeight", 20)
                    .containsEntry("updateWeight", 20);
            assertThat(contract.parameterSums()).containsExactly(
                    new WorkloadContract.ParameterSumContract(
                            List.of("readWeight", "createWeight", "updateWeight"), 100, "WEIGHTS_MUST_SUM_100"));
        });
        assertThat(catalog.workload("TASK_PRODUCER")).hasValueSatisfying(contract -> {
            assertThat(contract.version()).isEqualTo(1);
            assertThat(contract.requires()).containsExactly(Capability.HTTP, Capability.TASK_CREATE);
            assertThat(contract.parameters()).extracting(p -> p.name() + ":" + p.min() + ".." + p.max())
                    .containsExactly("requestsPerSecond:1..50", "virtualUsers:1..20", "durationSeconds:10..600");
            assertThat(contract.initialParameters())
                    .containsEntry("requestsPerSecond", 5)
                    .containsEntry("virtualUsers", 2)
                    .containsEntry("durationSeconds", 60)
                    .hasSize(3);
            assertThat(contract.parameterSums()).isEmpty();
        });
        assertThat(catalog.workload("UNKNOWN_LOAD")).isEmpty();
    }

    @Test
    void refusesToStartWhenALoadProfileHasTwoDefinitions() {
        assertThatThrownBy(() -> new ContractCatalog(List.of(new HttpServiceDefinition(), new WorkerDefinition(),
                new PostgresqlDefinition(), new RedisDefinition(), new RabbitmqDefinition(),
                new LoadBalancerDefinition()),
                List.of(new ConstantHttpDefinition(), new ConstantHttpDefinition())))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("CONSTANT_HTTP has more than one definition");
    }

    @Test
    void acceptsConfigurationsInsideTheLimits() {
        assertThat(check(ComponentType.HTTP_SERVICE, "STATELESS", Map.of(
                "responseDelayMs", 0, "responseJitterMs", 0, "maxConcurrentRequests", 1, "errorRatePercent", 0)))
                .isEmpty();
        assertThat(check(ComponentType.HTTP_SERVICE, "STATELESS", Map.of(
                "responseDelayMs", 5000, "responseJitterMs", 5000, "maxConcurrentRequests", 20,
                "errorRatePercent", 100))).isEmpty();
        assertThat(check(ComponentType.HTTP_SERVICE, "CACHE_ASIDE", Map.of(
                "responseDelayMs", 0, "responseJitterMs", 0, "maxConcurrentRequests", 20, "errorRatePercent", 0,
                "cacheTtlSeconds", 600))).isEmpty();
        assertThat(check(ComponentType.HTTP_SERVICE, "DOWNSTREAM_HTTP", Map.of(
                "responseDelayMs", 0, "responseJitterMs", 0, "maxConcurrentRequests", 20, "errorRatePercent", 0,
                "downstreamTimeoutMs", 9000))).isEmpty();
        assertThat(check(ComponentType.WORKER, "CONSUMER",
                Map.of("processingMs", 0, "concurrency", 1, "failurePercent", 0, "maxAttempts", 1))).isEmpty();
        assertThat(check(ComponentType.WORKER, "CONSUMER",
                Map.of("processingMs", 5000, "concurrency", 20, "failurePercent", 100, "maxAttempts", 5))).isEmpty();
        assertThat(check(ComponentType.POSTGRESQL, "DEFAULT", Map.of("queryDelayMs", 0))).isEmpty();
        assertThat(check(ComponentType.POSTGRESQL, "DEFAULT", Map.of("queryDelayMs", 1000))).isEmpty();
        assertThat(check(ComponentType.LOAD_BALANCER, "ROUND_ROBIN",
                Map.of("healthCheckIntervalMs", 500, "unhealthyThreshold", 1, "healthyThreshold", 1))).isEmpty();
        assertThat(check(ComponentType.LOAD_BALANCER, "LEAST_CONNECTIONS",
                Map.of("healthCheckIntervalMs", 30000, "unhealthyThreshold", 10, "healthyThreshold", 10))).isEmpty();
        assertThat(check(ComponentType.REDIS, "DEFAULT", Map.of())).isEmpty();
        assertThat(check(ComponentType.RABBITMQ, "DEFAULT", Map.of())).isEmpty();
    }

    @Test
    void enforcesLoadBalancerHealthCheckParameterPresenceAndBounds() {
        ProfileContract roundRobin = catalog.find(ComponentType.LOAD_BALANCER).orElseThrow()
                .profile("ROUND_ROBIN").orElseThrow();
        assertThat(roundRobin.parameters()).extracting(p -> p.name() + ":" + p.min() + ".." + p.max())
                .containsExactly("healthCheckIntervalMs:500..30000", "unhealthyThreshold:1..10",
                        "healthyThreshold:1..10");

        assertThat(check(ComponentType.LOAD_BALANCER, "ROUND_ROBIN", Map.of()))
                .extracting(ContractViolation::code, ContractViolation::field)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "healthCheckIntervalMs"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "unhealthyThreshold"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "healthyThreshold"));

        assertThat(check(ComponentType.LOAD_BALANCER, "LEAST_CONNECTIONS",
                Map.of("healthCheckIntervalMs", 499, "unhealthyThreshold", 11, "healthyThreshold", 0)))
                .extracting(ContractViolation::code, ContractViolation::field)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "healthCheckIntervalMs"),
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "unhealthyThreshold"),
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "healthyThreshold"));
    }

    @Test
    void enforcesWorkerConsumerParameterPresenceAndBounds() {
        ProfileContract consumer = catalog.find(ComponentType.WORKER).orElseThrow().profile("CONSUMER").orElseThrow();
        assertThat(consumer.parameters()).extracting(p -> p.name() + ":" + p.min() + ".." + p.max())
                .containsExactly("processingMs:0..5000", "concurrency:1..20", "failurePercent:0..100",
                        "maxAttempts:1..5");

        assertThat(check(ComponentType.WORKER, "CONSUMER", Map.of()))
                .extracting(ContractViolation::code, ContractViolation::field)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "processingMs"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "concurrency"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "failurePercent"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "maxAttempts"));

        assertThat(check(ComponentType.WORKER, "CONSUMER",
                Map.of("processingMs", 5001, "concurrency", 21, "failurePercent", 101, "maxAttempts", 0)))
                .extracting(ContractViolation::code, ContractViolation::field)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "processingMs"),
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "concurrency"),
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "failurePercent"),
                        org.assertj.core.groups.Tuple.tuple("PARAMETER_OUT_OF_RANGE", "maxAttempts"));
    }

    @Test
    void reportsEachProblemWithACodeAndTheFieldItConcerns() {
        assertThat(check(ComponentType.HTTP_SERVICE, "STATELESS", Map.of(
                "responseDelayMs", 5001, "responseJitterMs", 0, "maxConcurrentRequests", 20, "errorRatePercent", 0)))
                .containsExactly(new ContractViolation("PARAMETER_OUT_OF_RANGE", "responseDelayMs",
                        "responseDelayMs must be between 0 and 5000"));
        assertThat(check(ComponentType.HTTP_SERVICE, "STATELESS", Map.of("image", 1)))
                .extracting(ContractViolation::code, ContractViolation::field)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "responseDelayMs"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "responseJitterMs"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "maxConcurrentRequests"),
                        org.assertj.core.groups.Tuple.tuple("MISSING_PARAMETER", "errorRatePercent"),
                        org.assertj.core.groups.Tuple.tuple("UNEXPECTED_PARAMETER", "image"));
        assertThat(check(ComponentType.POSTGRESQL, "DEFAULT", Map.of("queryDelayMs", 1001)))
                .containsExactly(new ContractViolation("PARAMETER_OUT_OF_RANGE", "queryDelayMs",
                        "queryDelayMs must be between 0 and 1000"));
        assertThat(check(ComponentType.REDIS, "CACHE_ASIDE", Map.of()))
                .extracting(ContractViolation::code).containsExactly("UNKNOWN_PROFILE");
        assertThat(check(ComponentType.REDIS, null, Map.of()))
                .extracting(ContractViolation::code).containsExactly("MISSING_PROFILE");
    }

    private PortContract port(ComponentType type, String profile, String name) {
        return catalog.find(type).orElseThrow().profile(profile).orElseThrow().ports().stream()
                .filter(port -> port.name().equals(name)).findFirst().orElseThrow();
    }

    private List<ContractViolation> check(ComponentType type, String profile, Map<String, Integer> parameters) {
        return catalog.find(type).orElseThrow().check(new ComponentConfiguration(profile, parameters));
    }
}
