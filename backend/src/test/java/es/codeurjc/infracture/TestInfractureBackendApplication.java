package es.codeurjc.infracture;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.persistence.ComponentTemplateRepository;
import es.codeurjc.infracture.execution.application.ComponentStatus;
import es.codeurjc.infracture.execution.application.EvidenceRetentionService;
import es.codeurjc.infracture.execution.application.LoadReport;
import es.codeurjc.infracture.execution.application.LogLine;
import es.codeurjc.infracture.execution.application.ResourceUsage;
import es.codeurjc.infracture.execution.application.RuntimeEngine;
import es.codeurjc.infracture.execution.application.RuntimeEngineException;
import es.codeurjc.infracture.execution.application.RuntimeStatus;
import es.codeurjc.infracture.execution.application.StartCancelledException;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BooleanSupplier;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.springframework.web.servlet.function.RouterFunction;
import org.springframework.web.servlet.function.RouterFunctions;
import org.springframework.web.servlet.function.ServerResponse;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.postgresql.PostgreSQLContainer;

public class TestInfractureBackendApplication {

    public static void main(String[] args) {
        SpringApplication.from(InfractureBackendApplication::main)
                .with(PostgresTestcontainersConfiguration.class)
                .run(args);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class PostgresTestcontainersConfiguration {

        @Bean
        @ServiceConnection
        PostgreSQLContainer postgresContainer() {
            return new PostgreSQLContainer("postgres:18.7-alpine");
        }

        // Disposable image storage, so the harness never touches the developer's avatars.
        @Bean
        GenericContainer<?> storageContainer() {
            return new GenericContainer<>("rustfs/rustfs:1.0.7")
                    .withEnv("RUSTFS_ACCESS_KEY", "harness-storage")
                    .withEnv("RUSTFS_SECRET_KEY", "harness-storage-secret")
                    .withExposedPorts(9000)
                    .waitingFor(Wait.forHttp("/health").forPort(9000));
        }

        // Disposable test inbox for client-server integration and Playwright browser tests.
        @Bean
        GenericContainer<?> mailpitContainer() {
            GenericContainer<?> container = new GenericContainer<>(
                    "axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721")
                    .withExposedPorts(1025, 8025)
                    .waitingFor(Wait.forHttp("/readyz").forPort(8025));
            container.setPortBindings(List.of("127.0.0.1:18025:8025"));
            return container;
        }

        @Bean
        DynamicPropertyRegistrar storageProperties(
                @Qualifier("storageContainer") GenericContainer<?> storageContainer,
                @Qualifier("mailpitContainer") GenericContainer<?> mailpitContainer) {
            return registry -> {
                registry.add("infracture.storage.endpoint", () -> "http://%s:%d"
                        .formatted(storageContainer.getHost(), storageContainer.getMappedPort(9000)));
                registry.add("infracture.storage.access-key", () -> "harness-storage");
                registry.add("infracture.storage.secret-key", () -> "harness-storage-secret");
                registry.add("infracture.mail.host", mailpitContainer::getHost);
                registry.add("infracture.mail.port", () -> mailpitContainer.getMappedPort(1025));
                registry.add("infracture.mail.encryption", () -> "none");
                registry.add("infracture.mail.username", () -> "");
                registry.add("infracture.mail.password", () -> "");
                registry.add("infracture.mail.from", () -> "no-reply@infracture.local");
                registry.add("infracture.mail.from-name", () -> "Infracture");
            };
        }

        @Bean
        @Profile("integration-test")
        ApplicationRunner catalogueVariants(ComponentTemplateRepository repository) {
            return args -> {
                for (int variant = 1; variant <= 6; variant++) {
                    repository.save(new ComponentTemplate(
                            "worker-variant-" + variant,
                            "Worker variant " + variant,
                            ComponentType.WORKER,
                            true, new ComponentConfiguration("CONSUMER",
                                    Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3))));
                }
            };
        }

        // Real Docker runs are covered by ComposeRuntimeEngineIntegrationTests and test-execution-stack.sh;
        // this layer verifies the HTTP client contract without racing missing demo images.
        @Bean
        @Primary
        @Profile("integration-test")
        WaitingRuntimeEngine integrationTestRuntimeEngine() {
            return new WaitingRuntimeEngine();
        }

        // Test-only harness routes for integration and Playwright system suites.
        @Bean
        @Profile("integration-test")
        RouterFunction<ServerResponse> testHarnessRoutes(EvidenceRetentionService retention, Clock clock,
                WaitingRuntimeEngine engine) {
            return RouterFunctions.route()
                    .POST("/api/v1/test-harness/retention/purge", request -> {
                        long days = request.param("advanceDays").map(Long::parseLong).orElse(0L);
                        return ServerResponse.ok().body(retention.purge(clock.instant().plus(Duration.ofDays(days))));
                    })
                    .POST("/api/v1/test-harness/runtime-mode", request -> {
                        String mode = request.param("mode").orElse("waiting");
                        engine.setImmediateRunning("running".equalsIgnoreCase(mode));
                        return ServerResponse.ok().body(Map.of("mode", mode));
                    })
                    .build();
        }
    }

    private static final class WaitingRuntimeEngine implements RuntimeEngine {

        private volatile boolean immediateRunning;
        private final Map<UUID, ComponentStatus> nodeStatuses = new ConcurrentHashMap<>();

        void setImmediateRunning(boolean immediateRunning) {
            this.immediateRunning = immediateRunning;
            nodeStatuses.clear();
        }

        @Override
        public void up(ExecutionPlan plan, BooleanSupplier cancelled) {
            if (immediateRunning) {
                nodeStatuses.clear();
                plan.nodes().forEach(node -> nodeStatuses.put(node.key(), ComponentStatus.HEALTHY));
                return;
            }
            waitForStop(cancelled);
        }

        @Override
        public void startLoad(ExecutionPlan plan, BooleanSupplier cancelled) {
            if (immediateRunning) {
                return;
            }
            waitForStop(cancelled);
        }

        @Override
        public LoadReport stopLoad(ExecutionPlan plan) {
            return new LoadReport(null, null);
        }

        @Override
        public RuntimeStatus status(ExecutionPlan plan) {
            return new RuntimeStatus(Map.copyOf(nodeStatuses), null,
                    plan.proxy() == null ? null : ComponentStatus.HEALTHY);
        }

        @Override
        public void stopComponent(ExecutionPlan plan, UUID componentKey) {
            nodeStatuses.put(componentKey, ComponentStatus.EXITED);
        }

        @Override
        public void startComponent(ExecutionPlan plan, UUID componentKey) {
            nodeStatuses.put(componentKey, ComponentStatus.HEALTHY);
        }

        @Override
        public ComponentStatus componentStatus(ExecutionPlan plan, UUID componentKey) {
            return nodeStatuses.get(componentKey);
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
            nodeStatuses.clear();
        }

        private static void waitForStop(BooleanSupplier cancelled) {
            while (!cancelled.getAsBoolean()) {
                try {
                    Thread.sleep(100);
                } catch (InterruptedException exception) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeEngineException("Start interrupted", exception);
                }
            }
            throw new StartCancelledException("Start cancelled");
        }
    }
}
