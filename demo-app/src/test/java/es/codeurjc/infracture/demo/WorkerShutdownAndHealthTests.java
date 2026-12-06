package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.amqp.rabbit.listener.SimpleMessageListenerContainer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

// Verifies bounded shutdown never prematurely ACKs in-flight work (the unacked task returns to RabbitMQ and
// is not counted as completed) and /health reports DOWN when the consumer or broker stops.
@SpringBootTest(properties = {
        "APP_ROLE=worker", "APP_MODE=CONSUMER", "COMPONENT_NAME=slow-worker",
        "PROCESSING_MS=3000", "FAILURE_PERCENT=0", "MAX_ATTEMPTS=3",
        "infracture.worker.shutdown-timeout-ms=300" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@DirtiesContext
@Testcontainers
class WorkerShutdownAndHealthTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "worker-shutdown-secret";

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
    private SimpleMessageListenerContainer container;

    @Autowired
    private JsonMapper json;

    @Test
    void boundsShutdownWithoutAckingUnfinishedWorkAndReportsHealthDownWhenStoppedOrBrokerDies() throws Exception {
        byte[] body = json.writeValueAsBytes(new TaskMessage("in-flight-1", "orders-api", Instant.now(), null, 1L));
        MessageProperties props = new MessageProperties();
        props.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        props.setContentEncoding(StandardCharsets.UTF_8.name());
        props.setDeliveryMode(MessageDeliveryMode.PERSISTENT);
        props.setMessageId("in-flight-1");
        props.setHeader(TaskTopology.ATTEMPT_HEADER, TaskTopology.INITIAL_ATTEMPT);
        template.send("", TaskTopology.TASKS_QUEUE, new Message(body, props));

        // Wait until RabbitMQ reports the message as delivered and unacknowledged (ready=0, unacked=1)
        // during the 2500 ms simulated processing window, proving manual ACK is not sent before work finishes.
        String inFlightQueues = awaitQueueState("infracture\\.tasks\\s+0\\s+1");
        assertThat(inFlightQueues).containsPattern("infracture\\.tasks\\s+0\\s+1");
        assertThat(PrometheusText.counter(scrape(), "infracture_worker_tasks_completed_total")).hasValue(0.0);

        long stopStart = System.nanoTime();
        container.stop();
        long stopElapsedMs = Duration.ofNanos(System.nanoTime() - stopStart).toMillis();

        // Bounded stop (300 ms timeout) finishes well before the 2500 ms task could end.
        assertThat(stopElapsedMs).isLessThan(1800L);

        // Stopping the consumer makes /health report DOWN even while RabbitMQ is still up.
        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.components.workerConsumer.status").value("DOWN"));

        // The unacknowledged task returned to RabbitMQ as ready (ready=1, unacked=0) and can be received again.
        String requeuedQueues = awaitQueueState("infracture\\.tasks\\s+1\\s+0");
        assertThat(requeuedQueues).containsPattern("infracture\\.tasks\\s+1\\s+0");
        Message requeued = template.receive(TaskTopology.TASKS_QUEUE, 3000);
        assertThat(requeued).isNotNull();
        assertThat(requeued.getMessageProperties().getMessageId()).isEqualTo("in-flight-1");

        // Wait past the original 3000 ms sleep to confirm the waking thread never counts it as completed.
        Thread.sleep(2200);
        assertThat(PrometheusText.counter(scrape(), "infracture_worker_tasks_completed_total")).hasValue(0.0);

        // When RabbitMQ stops too, the rabbit health indicator also reports DOWN.
        RABBITMQ.stop();
        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.components.rabbit.status").value("DOWN"));
    }

    private String awaitQueueState(String pattern) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        String output = "";
        while (System.nanoTime() < deadline) {
            var result = RABBITMQ.execInContainer(
                    "rabbitmqctl", "list_queues", "-q", "name", "messages_ready", "messages_unacknowledged");
            output = result.getStdout().isEmpty() ? result.getStderr() : result.getStdout();
            if (output.lines().anyMatch(line -> line.matches(pattern))) {
                return output;
            }
            Thread.sleep(100);
        }
        return output;
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }
}
