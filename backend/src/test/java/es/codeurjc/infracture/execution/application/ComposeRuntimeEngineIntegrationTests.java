package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.HttpProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Load;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Proxy;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Route;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Wiring;
import es.codeurjc.infracture.execution.domain.LoadSummary;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;
import tools.jackson.databind.json.JsonMapper;

// Runs the real docker CLI against the Docker engine that Testcontainers also uses. A busybox node that
// serves its health page with httpd stands in for the demo image, which CI does not build.
// Each test names its containers after its own instance id, so they can run at once.
@Execution(ExecutionMode.CONCURRENT)
class ComposeRuntimeEngineIntegrationTests {

    private final String instance = "test-" + UUID.randomUUID().toString().replace("-", "");
    private final Map<String, String> labels =
            Map.of(PlanCompiler.INSTANCE_LABEL, instance, PlanCompiler.EXECUTION_LABEL, "1");
    private final ComposeRuntimeEngine engine = new ComposeRuntimeEngine(JsonMapper.builder().build(),
            new ExecutionCredentials(), "");
    private static final UUID PROBE = UUID.fromString("0b6c1f4e-8a2d-4e7b-9c3f-5d1a2b3c4d5e");
    private static final UUID CALLER = UUID.fromString("1c7d2f5a-9b3e-4f8c-ad4a-6e2b3c4d5e6f");
    private static final Limits LIMITS = new Limits(0.5, 384L << 20, 200);
    private static final LoadSummary SUMMARY = new LoadSummary(3L, 0L, 0L, 1.5, 2.0, null);
    private static final BooleanSupplier NEVER = () -> false;

    @AfterEach
    void removeEverything() {
        engine.down(plan());
    }

    @Test
    void startsAHealthyPlanAndLeavesNothingAfterDown() {
        engine.up(plan(), NEVER);

        assertThat(docker("container", "ls", "-q", "--filter", "health=healthy", "--filter", label())).hasSize(1);
        assertThat(docker("network", "ls", "-q", "--filter", label())).hasSize(1);

        engine.down(plan());

        assertThat(labelled()).isEmpty();
    }

    @Test
    void reportsTheStatusOfEachService() {
        engine.up(plan(), NEVER);
        assertThat(engine.status(plan())).isEqualTo(new RuntimeStatus(Map.of(PROBE, ComponentStatus.HEALTHY), null));

        docker("container", "stop", "-t", "1", "infracture-" + instance + "-exec-1-probe-1");

        assertThat(engine.status(plan())).isEqualTo(new RuntimeStatus(Map.of(PROBE, ComponentStatus.EXITED), null));
    }

    @Test
    void readsTheRealUsageOfARunningServiceAndNothingOnceItStops() {
        engine.up(plan(), NEVER);

        ResourceUsage usage = engine.usage(plan()).get(PROBE);

        assertThat(usage.cpuPercent()).isNotNull().isGreaterThanOrEqualTo(0.0);
        assertThat(usage.memoryBytes()).isNotNull().isPositive();

        docker("container", "stop", "-t", "1", "infracture-" + instance + "-exec-1-probe-1");

        assertThat(engine.usage(plan())).isEmpty();
    }

    // Compose would replace ${HOME} with the value from the backend's own environment, and reject "$5".
    @Test
    void passesTextWithDollarSignsToTheContainerAsWritten() {
        ExecutionPlan plan = plan(SERVE, Map.of("COMPONENT_NAME", "${HOME} costs $5"));

        engine.up(plan, NEVER);

        assertThat(docker("container", "inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}",
                "infracture-" + instance + "-exec-1-probe-1")).contains("COMPONENT_NAME=${HOME} costs $5");
        assertThat(engine.status(plan).nodes()).containsExactly(Map.entry(PROBE, ComponentStatus.HEALTHY));
    }

    @Test
    void readsWhatEachServicePrintedWithItsTimeAndFromAGivenTime() throws InterruptedException {
        ExecutionPlan plan = plan("echo first line; echo 'second | line'; " + SERVE, Map.of());
        engine.up(plan, NEVER);
        List<LogLine> lines = engine.logs(plan, null);
        for (int attempt = 0; attempt < 20 && lines.size() < 2; attempt++) {
            Thread.sleep(250);
            lines = engine.logs(plan, null);
        }

        assertThat(lines).extracting(LogLine::node, LogLine::text)
                .containsExactly(tuple(PROBE, "first line"), tuple(PROBE, "second | line"));
        assertThat(lines.getFirst().at()).isBeforeOrEqualTo(lines.getLast().at())
                .isAfter(Instant.now().minusSeconds(60));
        assertThat(engine.logs(plan, lines.getLast().at().plusNanos(1))).isEmpty();
    }

    @Test
    void joinsTheBackendToTheNetworkAndLeavesItBeforeCleanup() {
        String backend = "infracture-" + instance + "-backend";
        // Named like the platform's network, which sorts after the experiment's: Docker would give the
        // default route to the experiment's network unless the backend joins it with a lower priority.
        String platform = "infracture-" + instance + "_default";
        docker("network", "create", platform);
        docker("container", "run", "-d", "--quiet", "--name", backend, "--network", platform, "busybox:1.37",
                "sleep", "300");
        ComposeRuntimeEngine inContainer = new ComposeRuntimeEngine(JsonMapper.builder().build(),
                new ExecutionCredentials(), backend);
        try {
            String defaultRoute = defaultRoute(backend);
            inContainer.up(plan(), NEVER);
            assertThat(docker("container", "inspect", "-f", "{{range $name, $n := .NetworkSettings.Networks}}"
                    + "{{$name}} {{end}}", backend).getFirst())
                    .contains("infracture-" + instance + "-exec-1_exec");
            // A new default route would leave the backend's open connections, such as event streams,
            // without their replies on Linux.
            assertThat(defaultRoute(backend)).isEqualTo(defaultRoute);

            inContainer.down(plan());

            assertThat(labelled()).isEmpty();
        } finally {
            docker("container", "rm", "-f", backend);
            docker("network", "rm", platform);
        }
    }

    private static String defaultRoute(String container) {
        return docker("exec", container, "ip", "route").stream()
                .filter(route -> route.startsWith("default")).findFirst().orElseThrow();
    }

    @Test
    void runsAPersistentPostgresqlWithLabelledVolumeAndCleansItOnDown() {
        ExecutionPlan plan = databasePlan();

        engine.up(plan, NEVER);

        String database = "infracture-" + instance + "-exec-1-c-" + PlanCompilerTests.DATABASE + "-1";
        String consumer = "infracture-" + instance + "-exec-1-c-" + plan.nodes().getFirst().key() + "-1";
        String password = environment(consumer, "DATABASE_PASSWORD");
        assertThat(password).matches("[A-Za-z0-9_-]{43}");
        assertThat(environment(database, "POSTGRES_PASSWORD")).isEqualTo(password);
        assertThat(docker("exec", "-e", "PGPASSWORD=" + password, database, "psql", "-h", "127.0.0.1", "-U", "app",
                "-d", "app", "-tAc", "select current_user")).containsExactly("app");
        assertThat(docker("container", "inspect", "-f", "{{.Config.User}} {{len .Mounts}}", database))
                .containsExactly("70:70 1");
        String mount = docker("container", "inspect", "-f",
                "{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}}{{end}}", database).getFirst();
        String[] parts = mount.split(" ");
        assertThat(parts).hasSize(3);
        assertThat(parts[0]).isEqualTo("volume");
        String volumeName = parts[1];
        assertThat(parts[2]).isEqualTo("/var/lib/postgresql");
        assertThat(docker("volume", "inspect", "-f",
                "{{index .Labels \"" + PlanCompiler.INSTANCE_LABEL + "\"}} "
                        + "{{index .Labels \"" + PlanCompiler.EXECUTION_LABEL + "\"}} "
                        + "{{index .Labels \"" + PlanCompiler.COMPONENT_LABEL + "\"}}",
                volumeName)).containsExactly(instance + " 1 " + PlanCompilerTests.DATABASE);

        long usedKb = Long.parseLong(docker("exec", database, "du", "-sk", "/var/lib/postgresql")
                .getFirst().split("\\s+")[0]);
        assertThat(usedKb).isLessThanOrEqualTo(150L * 1024);

        assertThat(JsonMapper.builder().build().writeValueAsString(plan)).doesNotContain(password);
        assertThat(engine.status(plan).nodes()).containsOnly(
                Map.entry(PlanCompilerTests.DATABASE, ComponentStatus.HEALTHY),
                Map.entry(plan.nodes().getFirst().key(), ComponentStatus.HEALTHY));

        engine.down(plan);

        assertThat(labelled()).isEmpty();
        assertThat(docker("volume", "ls", "-q", "--filter", "name=^" + volumeName + "$")).isEmpty();
    }

    @Test
    void removesLabelledVolumesWhenStartFails() {
        ExecutionPlan plan = databasePlan(new HttpProbe(8080, "/missing", 1, 2, 1, 0));

        assertThatThrownBy(() -> engine.up(plan, NEVER))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessageStartingWith("docker compose up failed:")
                .hasMessageContaining("unhealthy");

        List<String> createdVolumes = docker("volume", "ls", "-q", "--filter", label());
        assertThat(createdVolumes).hasSize(1);
        String volumeName = createdVolumes.getFirst();
        assertThat(docker("volume", "inspect", "-f",
                "{{index .Labels \"" + PlanCompiler.INSTANCE_LABEL + "\"}} "
                        + "{{index .Labels \"" + PlanCompiler.EXECUTION_LABEL + "\"}} "
                        + "{{index .Labels \"" + PlanCompiler.COMPONENT_LABEL + "\"}}",
                volumeName)).containsExactly(instance + " 1 " + PlanCompilerTests.DATABASE);

        engine.down(plan);

        assertThat(labelled()).isEmpty();
        assertThat(docker("volume", "ls", "-q", "--filter", "name=^" + volumeName + "$")).isEmpty();
    }

    private static String environment(String container, String name) {
        return docker("container", "inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}", container).stream()
                .filter(variable -> variable.startsWith(name + "=")).map(variable -> variable.substring(
                        name.length() + 1))
                .findFirst().orElseThrow();
    }

    private ExecutionPlan databasePlan() {
        return databasePlan(new HttpProbe(8080, "/health", 1, 2, 1, 10));
    }

    private ExecutionPlan databasePlan(HttpProbe consumerHealth) {
        ExecutionPlan compiled = new PlanCompiler(List.of(new HttpServiceDriver("unused"),
                new PostgresqlDriver("postgres:18.7-alpine")), instance, "unused")
                .compile(PlanCompilerTests.databaseExecution(1L));
        Node orders = compiled.nodes().getFirst();
        Node consumer = new Node(orders.key(), orders.host(),
                new Container("busybox:1.37", List.of("sh", "-c", SERVE), null, List.of()), orders.wiring(),
                consumerHealth, null, null, LIMITS);
        return new ExecutionPlan(plan().project(), labels, List.of(consumer, compiled.nodes().getLast()), null);
    }

    @Test
    void startsTheLoadOnlyWhenAskedAndKeepsItsSummaryWhenStopped() {
        ExecutionPlan plan = withLoad("while true; do sleep 1; done");
        engine.up(plan, NEVER);
        assertThat(engine.status(plan)).isEqualTo(new RuntimeStatus(Map.of(PROBE, ComponentStatus.HEALTHY), null));
        assertThat(engine.stopLoad(plan)).isEqualTo(new LoadReport(null, null));

        engine.startLoad(plan, NEVER);
        assertThat(engine.status(plan).load()).isEqualTo(ComponentStatus.HEALTHY);

        LoadReport report = engine.stopLoad(plan);
        assertThat(report).isEqualTo(new LoadReport(105, SUMMARY));
        assertThat(report.completed()).isFalse();
        assertThat(engine.stopLoad(plan)).isEqualTo(report);

        engine.down(plan);
        assertThat(labelled()).isEmpty();
    }

    @Test
    void readsTheSummaryOfALoadThatEndedOnItsOwn() throws InterruptedException {
        ExecutionPlan plan = withLoad("true");
        engine.up(plan, NEVER);
        engine.startLoad(plan, NEVER);
        while (engine.status(plan).load() != ComponentStatus.EXITED) {
            Thread.sleep(200);
        }

        assertThat(engine.stopLoad(plan)).isEqualTo(new LoadReport(0, SUMMARY));
    }

    @Test
    void reportsAnUnhealthyServiceAndCleansUpWhatItCreated() {
        assertThatThrownBy(() -> engine.up(unhealthy(), NEVER))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessageStartingWith("docker compose up failed:")
                .hasMessageContaining("unhealthy");

        engine.down(unhealthy());

        assertThat(labelled()).isEmpty();
    }

    // The first health check runs only after its interval, so the start waits until Stop cancels it.
    @Test
    void cancelsAStartThatWaitsForHealthAndLeavesNothingAfterDown() {
        ExecutionPlan slow = plan(SERVE, Map.of(), new HttpProbe(8080, "/health", 300, 2, 1, 10));
        Instant stopAt = Instant.now().plusSeconds(2);

        assertThatThrownBy(() -> engine.up(slow, () -> Instant.now().isAfter(stopAt)))
                .isInstanceOf(StartCancelledException.class)
                .hasMessage("docker compose up was cancelled because the execution is stopping");
        assertThat(Duration.between(stopAt, Instant.now())).isLessThan(Duration.ofSeconds(30));

        engine.down(slow);

        assertThat(labelled()).isEmpty();
    }

    // A volume of the execution that a container of someone else uses cannot be removed. The cleanup fails,
    // leaves that container alone and succeeds once the volume is free.
    @Test
    void failsTheCleanupOfAVolumeInUseAndRetriesItWithoutTouchingOtherContainers() {
        String volume = docker("volume", "create", "--label", label(PlanCompiler.INSTANCE_LABEL),
                "--label", label(PlanCompiler.EXECUTION_LABEL)).getLast();
        String other = docker("container", "run", "-d", "--quiet", "-v", volume + ":/data", "busybox:1.37",
                "sleep", "300").getLast();
        try {
            assertThatThrownBy(() -> engine.down(plan()))
                    .isInstanceOf(RuntimeEngineException.class)
                    .hasMessageStartingWith("docker volume rm failed:");
            assertThat(docker("container", "ls", "-q", "--no-trunc", "--filter", "id=" + other)).hasSize(1);
        } finally {
            docker("container", "rm", "-f", other);
        }

        engine.down(plan());

        assertThat(labelled()).isEmpty();
    }

    @Test
    void removesLabelledContainersThatComposeDoesNotKnow() {
        docker("container", "run", "-d", "--quiet", "--label", label(PlanCompiler.INSTANCE_LABEL),
                "--label", label(PlanCompiler.EXECUTION_LABEL), "busybox:1.37", "sleep", "300");

        engine.down(plan());

        assertThat(labelled()).isEmpty();
    }

    @Test
    void stopAndStartComponentPreserveContainerIdWithoutStartingStoppedDependencies() {
        ExecutionPlan plan = dependentPlan();
        engine.up(plan, NEVER);

        String probeBefore = containerId(PROBE);
        String callerBefore = containerId(CALLER);

        engine.stopComponent(plan, PROBE);
        engine.stopComponent(plan, CALLER);
        assertThat(engine.componentStatus(plan, PROBE)).isEqualTo(ComponentStatus.EXITED);
        assertThat(engine.componentStatus(plan, CALLER)).isEqualTo(ComponentStatus.EXITED);

        // Starting the dependent node via docker container start must NOT start its stopped depends_on target.
        engine.startComponent(plan, CALLER);
        assertThat(containerId(CALLER)).isEqualTo(callerBefore);
        assertThat(engine.componentStatus(plan, CALLER)).isNotEqualTo(ComponentStatus.EXITED);
        assertThat(engine.componentStatus(plan, PROBE)).isEqualTo(ComponentStatus.EXITED);

        engine.startComponent(plan, PROBE);
        assertThat(containerId(PROBE)).isEqualTo(probeBefore);
        assertThat(engine.componentStatus(plan, PROBE)).isNotEqualTo(ComponentStatus.EXITED);
    }

    @Test
    void routesTrafficThroughConfinedToxiproxySurvivesTargetStopStartReportsProxyFailureAndCleansUp()
            throws InterruptedException {
        ExecutionPlan plan = proxiedPlan();
        engine.up(plan, NEVER);
        try {
            RuntimeStatus status = engine.status(plan);
            assertThat(status.proxy()).isEqualTo(ComponentStatus.HEALTHY);
            assertThat(status.nodes()).containsOnly(
                    Map.entry(PROBE, ComponentStatus.HEALTHY),
                    Map.entry(CALLER, ComponentStatus.HEALTHY));

            String callerContainer = "infracture-" + instance + "-exec-1-c-" + CALLER + "-1";
            assertThat(docker("exec", callerContainer, "wget", "-qO-", "http://p-" + PROBE + ":20000/health"))
                    .containsExactly("ok");

            // Stopping the target breaks proxied calls; restarting it restores traffic through the same route.
            engine.stopComponent(plan, PROBE);
            assertThat(engine.componentStatus(plan, PROBE)).isEqualTo(ComponentStatus.EXITED);
            assertThatThrownBy(() -> docker("exec", callerContainer, "wget", "-qO-", "-T", "3",
                    "http://p-" + PROBE + ":20000/health")).isInstanceOf(AssertionError.class);

            engine.startComponent(plan, PROBE);
            Instant recoveryDeadline = Instant.now().plusSeconds(20);
            while (Instant.now().isBefore(recoveryDeadline)
                    && engine.componentStatus(plan, PROBE) != ComponentStatus.HEALTHY) {
                Thread.sleep(250);
            }
            assertThat(engine.componentStatus(plan, PROBE)).isEqualTo(ComponentStatus.HEALTHY);
            assertThat(docker("exec", callerContainer, "wget", "-qO-", "http://p-" + PROBE + ":20000/health"))
                    .containsExactly("ok");

            String proxyContainer = "infracture-" + instance + "-exec-1-proxy-1-1";
            assertThat(docker("container", "inspect", "-f",
                    "{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} "
                            + "{{.HostConfig.SecurityOpt}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}} "
                            + "{{.HostConfig.NanoCpus}}",
                    proxyContainer))
                    .containsExactly("65532:65532 true [ALL] [no-new-privileges:true] 134217728 64 500000000");
            assertThat(engine.usage(plan).keySet()).containsOnly(PROBE, CALLER);
            assertThat(engine.logs(plan, null)).allSatisfy(line -> assertThat(line.node()).isIn(PROBE, CALLER));

            docker("container", "kill", proxyContainer);
            assertThat(engine.status(plan).proxy()).isEqualTo(ComponentStatus.EXITED);
        } finally {
            engine.down(plan);
        }
        assertThat(labelled()).isEmpty();
    }

    @Test
    void failsStartWhenPostNodeVerificationDetectsMissingProxyRoutes() {
        JsonMapper mapper = JsonMapper.builder().build();
        AtomicInteger verifyCalls = new AtomicInteger();
        ToxiproxyClient failingSecondVerify = new ToxiproxyClient(mapper) {
            @Override
            void verifyRoutes(URI baseUri, String authToken, List<Route> routes) {
                super.verifyRoutes(baseUri, authToken, routes);
                if (verifyCalls.incrementAndGet() >= 2) {
                    throw new RuntimeEngineException("Connection proxy is missing active route after node startup");
                }
            }
        };
        ComposeRuntimeEngine guardedEngine = new ComposeRuntimeEngine(mapper, new ExecutionCredentials(),
                failingSecondVerify, "");
        ExecutionPlan plan = proxiedPlan();
        try {
            assertThatThrownBy(() -> guardedEngine.up(plan, NEVER))
                    .isInstanceOf(RuntimeEngineException.class)
                    .hasMessage("Connection proxy is missing active route after node startup");
            assertThat(verifyCalls.get()).isEqualTo(2);
        } finally {
            guardedEngine.down(plan);
        }
        assertThat(labelled()).isEmpty();
    }

    private ExecutionPlan proxiedPlan() {
        HttpProbe health = new HttpProbe(8080, "/health", 1, 2, 1, 10);
        Node probe = new Node(PROBE, "c-" + PROBE,
                new Container("busybox:1.37", List.of("sh", "-c", SERVE), null, List.of()),
                new Wiring(Map.of(), Map.of(), List.of()), health, null, null, LIMITS);
        Node caller = new Node(CALLER, "c-" + CALLER,
                new Container("busybox:1.37", List.of("sh", "-c", SERVE), null, List.of()),
                new Wiring(Map.of(), Map.of(), List.of(PROBE)), health, null, null, LIMITS);
        Proxy proxy = new Proxy(PlanCompiler.DEFAULT_PROXY_IMAGE, "proxy-1", PlanCompiler.PROXY_API_PORT,
                PlanCompiler.PROXY_USER, PlanCompiler.PROXY_LIMITS,
                List.of(new Route(CALLER + ":downstream:" + PROBE, "p-" + PROBE, 20000, "c-" + PROBE + ".:8080")));
        return new ExecutionPlan("infracture-" + instance + "-exec-1", labels, List.of(probe, caller), null, proxy);
    }

    @Test
    void leavesContainersOfOtherExecutionsAlone() {
        String other = docker("container", "run", "-d", "--quiet", "--label", label(PlanCompiler.INSTANCE_LABEL),
                "--label", PlanCompiler.EXECUTION_LABEL + "=2", "busybox:1.37", "sleep", "300").getLast();
        try {
            engine.down(plan());

            assertThat(docker("container", "ls", "-aq", "--no-trunc", "--filter", "id=" + other)).hasSize(1);
        } finally {
            docker("container", "rm", "-f", other);
        }
    }

    // Serves /health from /tmp, the only writable place, and ends at once on SIGTERM so down does not wait.
    private static final String SERVE = "mkdir -p /tmp/www && echo ok > /tmp/www/health && httpd -p 8080 -h /tmp/www"
            + " && trap 'exit 0' TERM && while true; do sleep 1; done";

    private ExecutionPlan plan() {
        return plan(SERVE, Map.of());
    }

    // The probe asks for a page httpd does not have, so the node never becomes healthy.
    private ExecutionPlan unhealthy() {
        return plan(SERVE, Map.of(), new HttpProbe(8080, "/missing", 1, 2, 1, 0));
    }

    private ExecutionPlan plan(String script, Map<String, String> environment) {
        return plan(script, environment, new HttpProbe(8080, "/health", 1, 2, 1, 10));
    }

    private ExecutionPlan plan(String script, Map<String, String> environment, HttpProbe health) {
        Node probe =
                new Node(PROBE, "probe", new Container("busybox:1.37", List.of("sh", "-c", script), null, List.of()),
                        new Wiring(environment, Map.of(), List.of()), health, null, null, LIMITS);
        return new ExecutionPlan("infracture-" + instance + "-exec-1", labels, List.of(probe), null);
    }

    private ExecutionPlan dependentPlan() {
        HttpProbe health = new HttpProbe(8080, "/health", 1, 2, 1, 10);
        Node probe =
                new Node(PROBE, "probe", new Container("busybox:1.37", List.of("sh", "-c", SERVE), null, List.of()),
                        new Wiring(Map.of(), Map.of(), List.of()), health, null, null, LIMITS);
        Node caller =
                new Node(CALLER, "caller", new Container("busybox:1.37", List.of("sh", "-c", SERVE), null, List.of()),
                        new Wiring(Map.of(), Map.of(), List.of(PROBE)), health, null, null, LIMITS);
        return new ExecutionPlan("infracture-" + instance + "-exec-1", labels, List.of(probe, caller), null);
    }

    private String containerId(UUID componentKey) {
        List<String> ids = docker("container", "ls", "-aq", "--no-trunc",
                "--filter", label(),
                "--filter", "label=" + PlanCompiler.COMPONENT_LABEL + "=" + componentKey);
        assertThat(ids).hasSize(1);
        return ids.getFirst();
    }

    // A shell stands in for k6: it prints the summary line when it ends, as the load scripts do.
    private ExecutionPlan withLoad(String body) {
        String summary = ComposeRuntimeEngine.SUMMARY_MARKER + "{\"requests\":3,\"failedRequests\":0,"
                + "\"droppedIterations\":0,\"averageLatencyMs\":1.5,\"p95LatencyMs\":2.0}";
        Load load = new Load("busybox:1.37", List.of("sh", "-c", "finish() { echo '" + summary + "'; }; "
                + "trap 'finish; exit 105' TERM; " + body + "; finish"), Map.of(), PROBE, LIMITS);
        ExecutionPlan plan = plan();
        return new ExecutionPlan(plan.project(), plan.labels(), plan.nodes(), load);
    }

    private List<String> labelled() {
        List<String> ids = new ArrayList<>();
        ids.addAll(docker("container", "ls", "-aq", "--filter", label()));
        ids.addAll(docker("network", "ls", "-q", "--filter", label()));
        ids.addAll(docker("volume", "ls", "-q", "--filter", label()));
        return ids;
    }

    private String label() {
        return "label=" + PlanCompiler.INSTANCE_LABEL + "=" + instance;
    }

    private String label(String key) {
        return key + "=" + labels.get(key);
    }

    private static List<String> docker(String... arguments) {
        List<String> command = new ArrayList<>(List.of("docker"));
        command.addAll(List.of(arguments));
        try {
            Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
            String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            assertThat(process.waitFor()).as(String.join(" ", command) + "\n" + output).isZero();
            List<String> lines = new ArrayList<>();
            for (String line : output.split("\\R")) {
                if (!line.isBlank()) {
                    lines.add(line.strip());
                }
            }
            return lines;
        } catch (IOException exception) {
            throw new IllegalStateException(exception);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(exception);
        }
    }
}
