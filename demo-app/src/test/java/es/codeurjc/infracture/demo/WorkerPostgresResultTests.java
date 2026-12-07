package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.codeurjc.infracture.demo.TaskTopology.TaskMessage;
import es.codeurjc.infracture.demo.WorkerPostgresResultConfiguration.PostgresWorkerResultStore;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.core.RabbitAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.json.JsonMapper;

// Worker CONSUMER with temporary PostgreSQL result store: verifies idempotent persistence in task_results,
// ACK only after commit, absence of HTTP ItemStore endpoints, bounded retries to infracture.tasks.failed and
// /health DOWN once PostgreSQL stops.
@SpringBootTest(properties = {
        "APP_ROLE=worker", "APP_MODE=CONSUMER", "COMPONENT_NAME=pg-worker",
        "PROCESSING_MS=10", "FAILURE_PERCENT=0", "MAX_ATTEMPTS=2" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@DirtiesContext
@Testcontainers
class WorkerPostgresResultTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "worker-pg-rabbit-secret";

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> RABBITMQ = new GenericContainer<>("rabbitmq:4-management-alpine")
            .withExposedPorts(5672)
            .withEnv("RABBITMQ_DEFAULT_USER", RABBIT_USER)
            .withEnv("RABBITMQ_DEFAULT_PASS", RABBIT_PASSWORD)
            .withEnv("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", "-rabbit vm_memory_high_watermark {absolute,\"288MiB\"}")
            .waitingFor(Wait.forListeningPort().withStartupTimeout(Duration.ofSeconds(60)));

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7-alpine");

    @DynamicPropertySource
    static void dependencies(DynamicPropertyRegistry registry) {
        registry.add("QUEUE_URL", () -> "amqp://" + RABBITMQ.getHost() + ":" + RABBITMQ.getMappedPort(5672));
        registry.add("QUEUE_USER", () -> RABBIT_USER);
        registry.add("QUEUE_PASSWORD", () -> RABBIT_PASSWORD);
        registry.add("RESULT_URL", () -> POSTGRES.getJdbcUrl().substring("jdbc:".length()));
        registry.add("RESULT_USER", POSTGRES::getUsername);
        registry.add("RESULT_PASSWORD", POSTGRES::getPassword);
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private RabbitTemplate template;

    @Autowired
    private RabbitAdmin admin;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private PostgresWorkerResultStore resultStore;

    @Autowired
    private JsonMapper json;

    @Test
    void persistsIdempotentResultsAndTransitionsToRetriesAndHealthDownWhenPostgresqlStops() throws Exception {
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components.rabbit.status").value("UP"))
                .andExpect(jsonPath("$.components.workerConsumer.status").value("UP"))
                .andExpect(jsonPath("$.components.db.status").value("UP"));

        // HTTP endpoints and ItemStore must stay inactive in worker role.
        mvc.perform(get("/")).andExpect(status().isNotFound());
        mvc.perform(get("/items/1")).andExpect(status().isNotFound());
        mvc.perform(post("/tasks")).andExpect(status().isNotFound());

        // Concurrent startup initialization against a shared database is idempotent.
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Callable<Void> init = () -> {
                resultStore.initialize();
                return null;
            };
            for (Future<Void> done : pool.invokeAll(List.of(init, init))) {
                done.get();
            }
        }

        // Publish two distinct tasks (one with sequence, one with null sequence) and one duplicate delivery.
        publishTask("pg-task-1", 1L);
        publishTask("pg-task-2", null);
        publishTask("pg-task-1", 1L);

        awaitCounter("infracture_worker_tasks_completed_total", 3.0);

        List<Map<String, Object>> rows = jdbc.sql(
                "SELECT task_id, sequence, worker, attempts, processed_at FROM task_results ORDER BY task_id")
                .query().listOfRows();
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0)).containsEntry("task_id", "pg-task-1")
                .containsEntry("sequence", 1L)
                .containsEntry("worker", "pg-worker")
                .containsEntry("attempts", 1);
        assertThat(rows.get(0).get("processed_at")).isNotNull();
        assertThat(rows.get(1)).containsEntry("task_id", "pg-task-2")
                .containsEntry("sequence", null)
                .containsEntry("worker", "pg-worker")
                .containsEntry("attempts", 1);

        String metrics = scrape();
        assertThat(PrometheusText.counter(metrics, "infracture_worker_results_written_total")).hasValue(2.0);
        assertThat(PrometheusText.counter(metrics, "infracture_worker_results_write_failed_total")).hasValue(0.0);
        assertThat(PrometheusText.counter(metrics, "infracture_worker_tasks_completed_total")).hasValue(3.0);
        assertThat(PrometheusText.counter(metrics, "infracture_database_queries_total")).isEmpty();
        assertThat(admin.getQueueInfo(TaskTopology.TASKS_QUEUE).getMessageCount()).isZero();
        assertThat(admin.getQueueInfo(TaskTopology.FAILED_QUEUE).getMessageCount()).isZero();

        // Stop PostgreSQL: /health reports DOWN and new tasks fail persistence into bounded retries -> failed queue.
        POSTGRES.stop();

        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.components.db.status").value("DOWN"));

        publishTask("pg-task-down", 99L);

        awaitCounter("infracture_worker_tasks_failed_total", 1.0);

        String afterFailure = scrape();
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_tasks_completed_total")).hasValue(3.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_tasks_retried_total")).hasValue(1.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_tasks_failed_total")).hasValue(1.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_results_written_total")).hasValue(2.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_results_write_failed_total")).hasValue(2.0);

        Message failed = template.receive(TaskTopology.FAILED_QUEUE, 3000);
        assertThat(failed).isNotNull();
        assertThat(failed.getMessageProperties().getMessageId()).isEqualTo("pg-task-down");
        assertThat((Integer) failed.getMessageProperties().getHeader(TaskTopology.ATTEMPT_HEADER)).isEqualTo(2);
        assertThat((String) failed.getMessageProperties().getHeader(TaskTopology.FAILED_REASON_HEADER))
                .isEqualTo(TaskTopology.MAX_ATTEMPTS_EXCEEDED);
    }

    private void publishTask(String id, Long sequence) {
        byte[] body = json.writeValueAsBytes(new TaskMessage(id, "orders-api", Instant.now(), null, sequence));
        MessageProperties props = new MessageProperties();
        props.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        props.setContentEncoding(StandardCharsets.UTF_8.name());
        props.setDeliveryMode(MessageDeliveryMode.PERSISTENT);
        props.setMessageId(id);
        props.setHeader(TaskTopology.ATTEMPT_HEADER, TaskTopology.INITIAL_ATTEMPT);
        template.send("", TaskTopology.TASKS_QUEUE, new Message(body, props));
    }

    private void awaitCounter(String name, double expected) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        double last = 0.0;
        while (System.nanoTime() < deadline) {
            last = PrometheusText.counter(scrape(), name).orElse(0.0);
            if (last >= expected) {
                return;
            }
            Thread.sleep(100);
        }
        fail("Timed out waiting for %s >= %s (last=%s)", name, expected, last);
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }
}
