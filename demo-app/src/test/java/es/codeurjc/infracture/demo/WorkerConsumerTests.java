package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.codeurjc.infracture.demo.TaskTopology.TaskMessage;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

// Worker CONSUMER against real authenticated rabbitmq:4-management-alpine: verifies health, consumption,
// manual ACK after processing, Prometheus counters, and absence of HTTP/producer endpoints and counters.
@SpringBootTest(properties = {
        "APP_ROLE=worker", "APP_MODE=CONSUMER", "COMPONENT_NAME=tasks-worker",
        "PROCESSING_MS=25", "FAILURE_PERCENT=0", "MAX_ATTEMPTS=3" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@Testcontainers
class WorkerConsumerTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "worker-test-secret";

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> RABBITMQ = new GenericContainer<>("rabbitmq:4-management-alpine")
            .withExposedPorts(5672)
            .withEnv("RABBITMQ_DEFAULT_USER", RABBIT_USER)
            .withEnv("RABBITMQ_DEFAULT_PASS", RABBIT_PASSWORD)
            .withEnv("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", "-rabbit vm_memory_high_watermark {absolute,\"288MiB\"}")
            .waitingFor(Wait.forListeningPort().withStartupTimeout(Duration.ofSeconds(60)));

    @DynamicPropertySource
    static void queue(DynamicPropertyRegistry registry) {
        registry.add("QUEUE_URL", () -> "amqp://" + RABBITMQ.getHost() + ":" + RABBITMQ.getMappedPort(5672));
        registry.add("QUEUE_USER", () -> RABBIT_USER);
        registry.add("QUEUE_PASSWORD", () -> RABBIT_PASSWORD);
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private RabbitTemplate template;

    @Autowired
    private RabbitAdmin admin;

    @Autowired
    private JsonMapper json;

    @Test
    void reportsRabbitAndActiveConsumerHealthWithoutExposingHttpBusinessEndpoints() throws Exception {
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components.rabbit.status").value("UP"))
                .andExpect(jsonPath("$.components.workerConsumer.status").value("UP"));

        mvc.perform(get("/")).andExpect(status().isNotFound());
        mvc.perform(get("/items/1")).andExpect(status().isNotFound());
        mvc.perform(post("/tasks")).andExpect(status().isNotFound());

        String metrics = scrape();
        assertThat(PrometheusText.counter(metrics, "infracture_requests_total")).isEmpty();
        assertThat(PrometheusText.counter(metrics, "infracture_tasks_published_total")).isEmpty();
        assertThat(PrometheusText.counter(metrics, "infracture_worker_tasks_completed_total")).isPresent();
    }

    @Test
    void consumesProcessesAndAcknowledgesRealTasksFromRabbitmq() throws Exception {
        String before = scrape();
        double completedBefore = PrometheusText.counter(before, "infracture_worker_tasks_completed_total")
                .orElseThrow();

        for (long seq = 1; seq <= 3; seq++) {
            publishTask("worker-ok-" + seq, seq);
        }

        awaitCompleted(completedBefore + 3.0);

        String after = scrape();
        assertThat(PrometheusText.counter(after, "infracture_worker_tasks_completed_total"))
                .hasValue(completedBefore + 3.0);
        assertThat(PrometheusText.counter(after, "infracture_worker_tasks_retried_total")).hasValue(0.0);
        assertThat(PrometheusText.counter(after, "infracture_worker_tasks_failed_total")).hasValue(0.0);
        assertThat(PrometheusText.counter(after, "infracture_worker_processing_time_avg_ms").orElseThrow())
                .isGreaterThanOrEqualTo(15.0);

        assertThat(admin.getQueueInfo(TaskTopology.TASKS_QUEUE).getMessageCount()).isZero();
        assertThat(admin.getQueueInfo(TaskTopology.FAILED_QUEUE).getMessageCount()).isZero();
    }

    private void publishTask(String id, long sequence) {
        byte[] body = json.writeValueAsBytes(new TaskMessage(id, "orders-api", Instant.now(), null, sequence));
        MessageProperties props = new MessageProperties();
        props.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        props.setContentEncoding(StandardCharsets.UTF_8.name());
        props.setDeliveryMode(MessageDeliveryMode.PERSISTENT);
        props.setMessageId(id);
        props.setHeader(TaskTopology.ATTEMPT_HEADER, TaskTopology.INITIAL_ATTEMPT);
        template.send("", TaskTopology.TASKS_QUEUE, new Message(body, props));
    }

    private void awaitCompleted(double expected) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < deadline) {
            double current = PrometheusText.counter(scrape(), "infracture_worker_tasks_completed_total").orElse(0.0);
            if (current >= expected) {
                return;
            }
            Thread.sleep(100);
        }
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }
}
