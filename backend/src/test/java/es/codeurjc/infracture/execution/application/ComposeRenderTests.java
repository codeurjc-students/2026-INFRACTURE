package es.codeurjc.infracture.execution.application;

import static es.codeurjc.infracture.execution.application.PlanCompilerTests.BROKER;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.CACHE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.DATABASE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.LOAD;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.LOAD_IMAGE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.POSTGRESQL_IMAGE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.RABBITMQ_IMAGE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.REDIS_IMAGE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.cacheAsideExecution;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.databaseExecution;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.downstreamExecution;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.execution;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.queueProducerExecution;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.reference;
import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Wiring;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.skyscreamer.jsonassert.JSONAssert;
import org.skyscreamer.jsonassert.JSONCompareMode;
import tools.jackson.databind.json.JsonMapper;

// The engine is the only place that writes Compose. The reference files are the Compose plans the backend
// stored before the plan was typed, so the same snapshot still reaches Docker as exactly the same file.
class ComposeRenderTests {

    private final PlanCompiler compiler = new PlanCompiler(List.of(new HttpServiceDriver("infracture/demo-app:0.1.0"),
            new PostgresqlDriver(POSTGRESQL_IMAGE), new RedisDriver(REDIS_IMAGE),
            new RabbitmqDriver(RABBITMQ_IMAGE)), "local", LOAD_IMAGE);

    @Test
    void rendersAStatelessServiceAsTheSameComposeFile() throws Exception {
        Map<String, Object> file = ComposeRuntimeEngine.render(compiler.compile(execution(12L)));

        JSONAssert.assertEquals(reference("execution/compose-stateless.json"),
                JsonMapper.builder().build().writeValueAsString(file), JSONCompareMode.STRICT);
    }

    // The load's Compose profile keeps `up --wait` from starting it with the nodes, and routes it through the proxy.
    @Test
    @SuppressWarnings("unchecked")
    void rendersTheLoadAndConnectionProxyWithAliasesConfinementAndAuthToken() {
        ExecutionPlan plan = compiler.compile(execution(12L, LOAD));
        Map<String, Object> file = ComposeRuntimeEngine.render(plan);
        Map<String, Map<String, Object>> services = (Map<String, Map<String, Object>>) file.get("services");

        assertThat(services).containsOnlyKeys("proxy-12", "c-" + plan.nodes().getFirst().key(), "workload");
        Map<String, Object> proxy = services.get("proxy-12");
        assertThat(proxy)
                .containsEntry("image", PlanCompiler.DEFAULT_PROXY_IMAGE)
                .containsEntry("command", List.of("-host=0.0.0.0"))
                .containsEntry("user", "65532:65532")
                .containsEntry("read_only", true)
                .containsEntry("tmpfs", List.of("/tmp"))
                .containsEntry("cap_drop", List.of("ALL"))
                .containsEntry("security_opt", List.of("no-new-privileges:true"))
                .doesNotContainKeys("ports", "privileged", "secrets", "restart");
        assertThat((Map<String, String>) proxy.get("labels"))
                .containsExactlyEntriesOf(plan.labels())
                .doesNotContainKey(PlanCompiler.COMPONENT_LABEL);
        assertThat((Map<String, Object>) proxy.get("environment"))
                .containsEntry("TOXIPROXY_AUTH_TOKEN", "${" + ExecutionCredentials.PROXY_TOKEN_VARIABLE + "}")
                .containsEntry("LOG_LEVEL", "error");
        assertThat((Map<String, Object>) proxy.get("networks"))
                .isEqualTo(Map.of("exec", Map.of("aliases", List.of("p-" + plan.nodes().getFirst().key()))));
        assertThat(proxy.get("dns_opt")).isEqualTo(List.of("ndots:1"));
        assertThat((Map<String, Object>) proxy.get("healthcheck"))
                .containsEntry("test", List.of("CMD", "/toxiproxy-cli", "-h", "http://127.0.0.1:8474", "list"))
                .containsEntry("retries", 3);
        assertThat(proxy.get("deploy")).isEqualTo(Map.of("resources", Map.of("limits", Map.of(
                "cpus", "0.5", "memory", "128M", "pids", 64))));

        Map<String, Object> workload = services.get("workload");
        assertThat(workload.get("profiles")).isEqualTo(List.of("load"));
        assertThat(workload.get("depends_on")).isEqualTo(Map.of(
                "proxy-12", Map.of("condition", "service_healthy"),
                "c-" + plan.nodes().getFirst().key(), Map.of("condition", "service_healthy")));
        assertThat((Map<String, Object>) workload.get("environment"))
                .containsEntry("TARGET_URL", "http://p-" + plan.nodes().getFirst().key() + ":20000/");

        // Host mode opens only an ephemeral loopback control port on the proxy service.
        Map<String, Map<String, Object>> hostServices =
                (Map<String, Map<String, Object>>) ComposeRuntimeEngine.render(plan, true).get("services");
        assertThat(hostServices.get("proxy-12").get("ports")).isEqualTo(List.of("127.0.0.1::8474"));
        assertThat(hostServices.get("c-" + plan.nodes().getFirst().key())).doesNotContainKey("ports");
        assertThat(hostServices.get("workload")).doesNotContainKey("ports");
    }

    @Test
    @SuppressWarnings("unchecked")
    void rendersADatabaseThatItsConsumersWaitForAlongWithProxyAndLabelledPersistentVolume() {
        ExecutionPlan plan = compiler.compile(databaseExecution(12L));
        Map<String, Object> file = ComposeRuntimeEngine.render(plan);
        Map<String, Map<String, Object>> services = (Map<String, Map<String, Object>>) file.get("services");

        String dbHost = "c-" + DATABASE;
        assertThat(services).containsKeys("proxy-12", plan.nodes().getFirst().host(), plan.nodes().get(1).host(),
                dbHost);
        assertThat(services.get(plan.nodes().getFirst().host()).get("depends_on")).isEqualTo(Map.of(
                "proxy-12", Map.of("condition", "service_healthy"),
                dbHost, Map.of("condition", "service_healthy")));
        assertThat(services.get(dbHost)).doesNotContainKey("depends_on");
        assertThat(services.get(dbHost).get("volumes")).isEqualTo(List.of(
                Map.of("type", "volume", "source", dbHost + "-0", "target", "/var/lib/postgresql")));
        assertThat(services.get(dbHost).get("tmpfs")).isEqualTo(
                List.of("/tmp", "/var/run/postgresql:uid=70,gid=70,mode=0700"));
        assertThat((Map<String, Object>) services.get("proxy-12").get("networks"))
                .isEqualTo(Map.of("exec", Map.of("aliases", List.of("p-" + DATABASE))));
    }

    @Test
    @SuppressWarnings("unchecked")
    void givesExperimentsNoPortsBindMountsPrivilegesOrSecrets() {
        for (ExecutionPlan plan : List.of(compiler.compile(execution(12L, LOAD)),
                compiler.compile(databaseExecution(12L)),
                compiler.compile(downstreamExecution(12L)),
                compiler.compile(cacheAsideExecution(12L)),
                compiler.compile(queueProducerExecution(12L)))) {
            Map<String, Object> file = ComposeRuntimeEngine.render(plan);
            Map<String, Map<String, Object>> services = (Map<String, Map<String, Object>>) file.get("services");
            Map<String, Map<String, Object>> declaredVolumes =
                    (Map<String, Map<String, Object>>) file.getOrDefault("volumes", Map.of());

            assertThat(file).doesNotContainKey("secrets");
            declaredVolumes.forEach((volumeName, definition) -> {
                assertThat(definition).containsOnlyKeys("labels");
                Map<String, String> labels = (Map<String, String>) definition.get("labels");
                assertThat(labels).containsAllEntriesOf(plan.labels())
                        .containsKey(PlanCompiler.COMPONENT_LABEL);
            });

            assertThat(services).isNotEmpty().allSatisfy((name, service) -> {
                assertThat(service).doesNotContainKeys("ports", "privileged", "secrets", "network_mode");
                if (service.containsKey("volumes")) {
                    List<Map<String, Object>> mounts = (List<Map<String, Object>>) service.get("volumes");
                    assertThat(mounts).isNotEmpty().allSatisfy(mount -> {
                        assertThat(mount).containsOnlyKeys("type", "source", "target")
                                .containsEntry("type", "volume");
                        assertThat(declaredVolumes).containsKey((String) mount.get("source"));
                        assertThat((String) mount.get("target")).startsWith("/");
                    });
                }
            });
        }
        assertThat(ComposeRuntimeEngine.render(compiler.compile(execution(12L, LOAD)))).doesNotContainKey("volumes");
        assertThat(ComposeRuntimeEngine.render(compiler.compile(downstreamExecution(12L))))
                .doesNotContainKey("volumes");
    }

    @Test
    void rendersDownstreamServicesWaitingForTheirSharedTargetHealthAndEscapesNames() {
        ExecutionPlan plan = compiler.compile(downstreamExecution(12L));
        Node gateway = plan.nodes().getFirst();
        Map<String, String> environment = new LinkedHashMap<>(gateway.wiring().environment());
        environment.put("DOWNSTREAM_NAME", "orders-$api");
        Node withDollar = new Node(gateway.key(), gateway.host(), gateway.container(),
                new Wiring(environment, gateway.wiring().secrets(), gateway.wiring().dependencies()), gateway.health(),
                gateway.evidence(), gateway.counters(), gateway.limits());
        ExecutionPlan modified = new ExecutionPlan(plan.project(), plan.labels(),
                List.of(withDollar, plan.nodes().get(1), plan.nodes().get(2)), null, plan.proxy());

        @SuppressWarnings("unchecked")
        Map<String, Map<String, Object>> services =
                (Map<String, Map<String, Object>>) ComposeRuntimeEngine.render(modified).get("services");
        String targetHost = plan.nodes().get(2).host();

        assertThat(services).hasSize(4);
        assertThat(services.get(gateway.host()).get("depends_on")).isEqualTo(Map.of(
                "proxy-12", Map.of("condition", "service_healthy"),
                targetHost, Map.of("condition", "service_healthy")));
        assertThat(services.get(plan.nodes().get(1).host()).get("depends_on")).isEqualTo(Map.of(
                "proxy-12", Map.of("condition", "service_healthy"),
                targetHost, Map.of("condition", "service_healthy")));
        @SuppressWarnings("unchecked")
        Map<String, Object> gatewayEnv = (Map<String, Object>) services.get(gateway.host()).get("environment");
        assertThat(gatewayEnv)
                .containsEntry("DOWNSTREAM_URL", "http://p-" + plan.nodes().get(2).key() + ":20000/")
                .containsEntry("DOWNSTREAM_NAME", "orders-$$api");
    }

    @Test
    void escapesTheUsersTextButNotThePasswordVariable() {
        ExecutionPlan plan = compiler.compile(databaseExecution(12L));
        Node orders = plan.nodes().getFirst();
        Map<String, String> environment = new LinkedHashMap<>(orders.wiring().environment());
        environment.put("COMPONENT_NAME", "${HOME} costs $5");
        Node typed = new Node(orders.key(), orders.host(), orders.container(),
                new Wiring(environment, orders.wiring().secrets(), orders.wiring().dependencies()), orders.health(),
                orders.evidence(), orders.counters(), orders.limits());
        ExecutionPlan withDollars = new ExecutionPlan(plan.project(), plan.labels(),
                List.of(typed, plan.nodes().get(1), plan.nodes().get(2)), null);

        @SuppressWarnings("unchecked")
        Map<String, Map<String, Map<String, Object>>> services =
                (Map<String, Map<String, Map<String, Object>>>) ComposeRuntimeEngine.render(withDollars)
                        .get("services");

        assertThat(services.get(orders.host()).get("environment"))
                .containsEntry("COMPONENT_NAME", "$${HOME} costs $$5")
                .containsEntry("DATABASE_PASSWORD", "${INFRACTURE_SECRET_7c2e4a6b8d0f4b1c9e3a5f7b9d1c3e5a}");
    }

    @Test
    @SuppressWarnings("unchecked")
    void rendersCacheAsideWithTwoHealthyDependenciesAndEscapedRedisAuth() {
        ExecutionPlan plan = compiler.compile(cacheAsideExecution(12L));
        Map<String, Object> file = ComposeRuntimeEngine.render(plan);
        Map<String, Map<String, Object>> services = (Map<String, Map<String, Object>>) file.get("services");

        assertThat(file).doesNotContainKey("secrets");
        Map<String, Map<String, Object>> volumes = (Map<String, Map<String, Object>>) file.get("volumes");
        String dbVolume = "c-" + DATABASE + "-0";
        assertThat(volumes).containsOnlyKeys(dbVolume);
        assertThat(volumes.get(dbVolume)).containsOnlyKeys("labels");
        assertThat((Map<String, String>) volumes.get(dbVolume).get("labels"))
                .containsEntry("io.infracture.instance", "local")
                .containsEntry("io.infracture.execution", "12")
                .containsEntry("io.infracture.component", DATABASE.toString());
        assertThat(services).allSatisfy((name, service) -> assertThat(service)
                .doesNotContainKeys("ports", "privileged", "secrets", "network_mode"));

        String cacheHost = "c-" + CACHE;
        String dbHost = "c-" + DATABASE;
        String cacheSecret = "${" + ExecutionCredentials.variable(CACHE) + "}";
        String dbSecret = "${" + ExecutionCredentials.variable(DATABASE) + "}";

        Map<String, Object> orders = services.get(plan.nodes().getFirst().host());
        assertThat(orders).doesNotContainKey("volumes");
        assertThat(orders.get("depends_on")).isEqualTo(Map.of(
                "proxy-12", Map.of("condition", "service_healthy"),
                cacheHost, Map.of("condition", "service_healthy"),
                dbHost, Map.of("condition", "service_healthy")));
        assertThat((Map<String, Object>) orders.get("environment"))
                .containsEntry("CACHE_URL", "redis://p-" + CACHE + ":20000")
                .containsEntry("CACHE_TTL_SECONDS", "60")
                .containsEntry("CACHE_PASSWORD", cacheSecret)
                .containsEntry("DATABASE_PASSWORD", dbSecret);

        Map<String, Object> redis = services.get(cacheHost);
        assertThat(redis).doesNotContainKey("volumes");
        assertThat(redis.get("user")).isEqualTo("999:1000");
        assertThat(redis.get("tmpfs")).isEqualTo(List.of("/tmp"));
        assertThat(redis.get("read_only")).isEqualTo(true);
        assertThat(redis.get("cap_drop")).isEqualTo(List.of("ALL"));
        assertThat((List<String>) redis.get("command")).last().asString()
                .contains("exec redis-server")
                .contains("--maxmemory-policy volatile-lru")
                .contains("--requirepass \"$$REDISCLI_AUTH\"");
        assertThat((Map<String, Object>) redis.get("environment"))
                .containsExactlyEntriesOf(Map.of("REDISCLI_AUTH", cacheSecret));
        Map<String, Object> health = (Map<String, Object>) redis.get("healthcheck");
        assertThat((List<String>) health.get("test")).last().asString().contains("$$(redis-cli");
    }

    @Test
    @SuppressWarnings("unchecked")
    void rendersQueueProducerWaitingForHealthyRabbitmqWithLabelledVolumeWatermarkAndHmacSecret() {
        ExecutionPlan plan = compiler.compile(queueProducerExecution(12L));
        Map<String, Object> file = ComposeRuntimeEngine.render(plan);
        Map<String, Map<String, Object>> services = (Map<String, Map<String, Object>>) file.get("services");

        assertThat(file).doesNotContainKey("secrets");
        assertThat(services).allSatisfy((name, service) -> {
            assertThat(service).doesNotContainKeys("ports", "privileged", "secrets", "network_mode");
            if (!"proxy-12".equals(name)) {
                assertThat(service).doesNotContainKey("command");
            }
        });

        String brokerHost = "c-" + BROKER;
        String brokerVolume = brokerHost + "-0";
        String brokerSecret = "${" + ExecutionCredentials.variable(BROKER) + "}";

        Map<String, Map<String, Object>> volumes = (Map<String, Map<String, Object>>) file.get("volumes");
        assertThat(volumes).containsOnlyKeys(brokerVolume);
        assertThat(volumes.get(brokerVolume)).containsOnlyKeys("labels");
        assertThat((Map<String, String>) volumes.get(brokerVolume).get("labels"))
                .containsEntry("io.infracture.instance", "local")
                .containsEntry("io.infracture.execution", "12")
                .containsEntry("io.infracture.component", BROKER.toString());

        Map<String, Object> producer = services.get(plan.nodes().getFirst().host());
        assertThat(producer).doesNotContainKey("volumes");
        assertThat(producer.get("depends_on")).isEqualTo(Map.of(
                "proxy-12", Map.of("condition", "service_healthy"),
                brokerHost, Map.of("condition", "service_healthy")));
        assertThat((Map<String, Object>) producer.get("environment"))
                .containsEntry("APP_MODE", "QUEUE_PRODUCER")
                .containsEntry("QUEUE_URL", "amqp://p-" + BROKER + ":20000")
                .containsEntry("QUEUE_USER", "app")
                .containsEntry("QUEUE_PASSWORD", brokerSecret);

        Map<String, Object> broker = services.get(brokerHost);
        assertThat(broker.get("user")).isEqualTo("100:101");
        assertThat(broker.get("tmpfs")).isEqualTo(List.of("/tmp"));
        assertThat(broker.get("volumes")).isEqualTo(List.of(
                Map.of("type", "volume", "source", brokerVolume, "target", "/var/lib/rabbitmq")));
        assertThat(broker.get("read_only")).isEqualTo(true);
        assertThat(broker.get("cap_drop")).isEqualTo(List.of("ALL"));
        assertThat(broker.get("security_opt")).isEqualTo(List.of("no-new-privileges:true"));
        assertThat((Map<String, Object>) broker.get("environment"))
                .containsEntry("RABBITMQ_DEFAULT_USER", "app")
                .containsEntry("RABBITMQ_DEFAULT_PASS", brokerSecret)
                .containsEntry("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", RabbitmqDriver.MEMORY_WATERMARK_ERL_ARGS);
        Map<String, Object> health = (Map<String, Object>) broker.get("healthcheck");
        assertThat(health.get("test"))
                .isEqualTo(List.of("CMD", "rabbitmq-diagnostics", "-q", "check_port_connectivity"));
        assertThat(health.get("timeout")).isEqualTo("5s");
    }
}
