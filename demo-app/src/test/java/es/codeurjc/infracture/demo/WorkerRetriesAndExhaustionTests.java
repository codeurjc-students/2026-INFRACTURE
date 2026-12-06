package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

// Real RabbitMQ verification of bounded retries with x-attempt and dead-lettering to infracture.tasks.failed
// without infinite loops.
@SpringBootTest(properties = {
        "APP_ROLE=worker", "APP_MODE=CONSUMER", "COMPONENT_NAME=failing-worker",
        "PROCESSING_MS=10", "FAILURE_PERCENT=100", "MAX_ATTEMPTS=3" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@Testcontainers
class WorkerRetriesAndExhaustionTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "worker-retry-secret";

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
    void retriesUpToMaxAttemptsThenRoutesToFailedQueueWithoutInfiniteLoop() throws Exception {
        publishTask("fail-task-1", 1L);
        publishTask("fail-task-2", 2L);

        awaitFailed(2.0);
        // Short pause to ensure no further redeliveries occur after exhaustion.
        Thread.sleep(200);

        String metrics = scrape();
        assertThat(PrometheusText.counter(metrics, "infracture_worker_tasks_completed_total")).hasValue(0.0);
        assertThat(PrometheusText.counter(metrics, "infracture_worker_tasks_retried_total")).hasValue(4.0);
        assertThat(PrometheusText.counter(metrics, "infracture_worker_tasks_failed_total")).hasValue(2.0);
        assertThat(admin.getQueueInfo(TaskTopology.TASKS_QUEUE).getMessageCount()).isZero();
        assertThat(admin.getQueueInfo(TaskTopology.FAILED_QUEUE).getMessageCount()).isEqualTo(2);

        Message firstFailed = template.receive(TaskTopology.FAILED_QUEUE, 2000);
        Message secondFailed = template.receive(TaskTopology.FAILED_QUEUE, 2000);
        assertThat(firstFailed).isNotNull();
        assertThat(secondFailed).isNotNull();
        for (Message failed : new Message[] { firstFailed, secondFailed }) {
            assertThat(failed.getMessageProperties().getReceivedDeliveryMode())
                    .isEqualTo(MessageDeliveryMode.PERSISTENT);
            assertThat((Integer) failed.getMessageProperties().getHeader(TaskTopology.ATTEMPT_HEADER)).isEqualTo(3);
            assertThat((String) failed.getMessageProperties().getHeader(TaskTopology.FAILED_REASON_HEADER))
                    .isEqualTo(TaskTopology.MAX_ATTEMPTS_EXCEEDED);
            JsonNode payload = json.readTree(new String(failed.getBody(), StandardCharsets.UTF_8));
            assertThat(payload.get("id").asString()).startsWith("fail-task-");
        }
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

    private void awaitFailed(double expected) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < deadline) {
            double current = PrometheusText.counter(scrape(), "infracture_worker_tasks_failed_total").orElse(0.0);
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
