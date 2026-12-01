package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.rabbitmq.client.AuthenticationFailureException;
import com.rabbitmq.client.ConnectionFactory;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.rabbit.core.RabbitAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

// QUEUE_PRODUCER against real authenticated rabbitmq:4-management-alpine configured like the execution plan.
@SpringBootTest(properties = {
        "APP_ROLE=http", "APP_MODE=QUEUE_PRODUCER", "COMPONENT_NAME=orders-api", "RESPONSE_DELAY_MS=0" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@Testcontainers
class QueueProducerTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "test-hmac-secret-value";

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> RABBITMQ = new GenericContainer<>("rabbitmq:4-management-alpine")
            .withExposedPorts(5672, 15692)
            .withEnv("RABBITMQ_DEFAULT_USER", RABBIT_USER)
            .withEnv("RABBITMQ_DEFAULT_PASS", RABBIT_PASSWORD)
            .withEnv("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", "-rabbit vm_memory_high_watermark {absolute,\"288MiB\"}")
            .waitingFor(Wait.forListeningPorts(5672, 15692).withStartupTimeout(Duration.ofSeconds(60)));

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
    void rejectsDefaultGuestCredentialsOnTheTemporaryBroker() {
        ConnectionFactory guest = new ConnectionFactory();
        guest.setHost(RABBITMQ.getHost());
        guest.setPort(RABBITMQ.getMappedPort(5672));
        guest.setUsername("guest");
        guest.setPassword("guest");
        guest.setConnectionTimeout(2000);

        assertThatThrownBy(() -> {
            try (var _ = guest.newConnection()) {
                // must fail before opening
            }
        }).isInstanceOf(AuthenticationFailureException.class);
    }

    @Test
    void reportsBrokerHealthAndRootResponseWithoutPublishingPhantomTasks() throws Exception {
        admin.purgeQueue(TaskTopology.TASKS_QUEUE, true);

        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components.rabbit.status").value("UP"));

        mvc.perform(get("/")).andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("QUEUE_PRODUCER"))
                .andExpect(jsonPath("$.queue").value(TaskTopology.TASKS_QUEUE));

        assertThat(admin.getQueueInfo(TaskTopology.TASKS_QUEUE).getMessageCount()).isZero();
        assertThat(admin.getQueueInfo(TaskTopology.FAILED_QUEUE)).isNotNull();
    }

    @Test
    void publishesConfirmedPersistentTasksUpdatesCountersAndExposesRabbitmqPrometheusMetrics() throws Exception {
        admin.purgeQueue(TaskTopology.TASKS_QUEUE, true);
        String before = scrape();
        double publishedBefore = PrometheusText.counter(before, "infracture_tasks_published_total").orElseThrow();
        double requestsBefore = PrometheusText.counter(before, "infracture_requests_total").orElseThrow();

        String acceptedBody = mvc.perform(post("/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workMs\":250,\"sequence\":7}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.id").isNotEmpty())
                .andExpect(jsonPath("$.queue").value(TaskTopology.TASKS_QUEUE))
                .andExpect(jsonPath("$.status").value("QUEUED"))
                .andExpect(jsonPath("$.workMs").value(250))
                .andExpect(jsonPath("$.sequence").value(7))
                .andReturn().getResponse().getContentAsString();
        String taskId = json.readTree(acceptedBody).get("id").asString();

        // Empty body is also valid for ad-hoc task creation.
        mvc.perform(post("/tasks")).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.id").isNotEmpty())
                .andExpect(jsonPath("$.queue").value(TaskTopology.TASKS_QUEUE))
                .andExpect(jsonPath("$.status").value("QUEUED"));

        // Invalid input returns 400 problem+json without publishing.
        mvc.perform(post("/tasks").contentType(MediaType.APPLICATION_JSON).content("{\"workMs\":9999}"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));

        String after = scrape();
        assertThat(PrometheusText.counter(after, "infracture_tasks_published_total")).hasValue(publishedBefore + 2.0);
        assertThat(PrometheusText.counter(after, "infracture_requests_total")).hasValue(requestsBefore + 3.0);

        // Verify RabbitMQ Prometheus plugin (:15692/metrics) reports the accumulated ready messages
        // (RabbitMQ emits queue statistics on a 5 s interval while a channel stays open).
        String brokerMetrics = waitForBrokerMetrics();
        assertThat(PrometheusText.counter(brokerMetrics, "rabbitmq_queue_messages_ready").orElse(0.0))
                .isGreaterThanOrEqualTo(2.0);
        assertThat(PrometheusText.counter(brokerMetrics, "rabbitmq_global_messages_routed_total").orElse(0.0))
                .isGreaterThanOrEqualTo(2.0);

        // Inspect the first real message sitting in infracture.tasks.
        Message delivered = template.receive(TaskTopology.TASKS_QUEUE, 2000);
        assertThat(delivered).isNotNull();
        assertThat(delivered.getMessageProperties().getReceivedDeliveryMode()).isEqualTo(MessageDeliveryMode.PERSISTENT);
        assertThat(delivered.getMessageProperties().getMessageId()).isEqualTo(taskId);
        Integer attempt = delivered.getMessageProperties().getHeader(TaskTopology.ATTEMPT_HEADER);
        assertThat(attempt).isEqualTo(1);
        JsonNode payload = json.readTree(new String(delivered.getBody(), StandardCharsets.UTF_8));
        assertThat(payload.get("id").asString()).isEqualTo(taskId);
        assertThat(payload.get("producer").asString()).isEqualTo("orders-api");
        assertThat(payload.get("workMs").asInt()).isEqualTo(250);
        assertThat(payload.get("sequence").asLong()).isEqualTo(7L);
        assertThat(payload.get("createdAt").asString()).isNotBlank();
    }

    @Test
    void returns503WhenQueueIsMissingSoUnroutableMessagesAreNeverAcknowledgedAs202() throws Exception {
        String before = scrape();
        double failedBefore = PrometheusText.counter(before, "infracture_tasks_publish_failed_total").orElseThrow();
        admin.deleteQueue(TaskTopology.TASKS_QUEUE);
        try {
            mvc.perform(post("/tasks").contentType(MediaType.APPLICATION_JSON).content("{\"workMs\":10}"))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));

            String after = scrape();
            assertThat(PrometheusText.counter(after, "infracture_tasks_publish_failed_total"))
                    .hasValue(failedBefore + 1.0);
        } finally {
            admin.declareQueue(TaskTopology.tasksQueue());
        }
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private static String waitForBrokerMetrics() throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        String body = scrapeBrokerMetrics();
        while (System.nanoTime() < deadline) {
            double ready = PrometheusText.counter(body, "rabbitmq_queue_messages_ready").orElse(0.0);
            double published = PrometheusText.counter(body, "rabbitmq_global_messages_routed_total").orElse(0.0);
            if (ready >= 2.0 && published >= 2.0) {
                return body;
            }
            Thread.sleep(500);
            body = scrapeBrokerMetrics();
        }
        return body;
    }

    private static String scrapeBrokerMetrics() throws Exception {
        try (HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            HttpRequest request = HttpRequest.newBuilder(
                    URI.create("http://" + RABBITMQ.getHost() + ":" + RABBITMQ.getMappedPort(15692) + "/metrics"))
                    .timeout(Duration.ofSeconds(5)).GET().build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            assertThat(response.statusCode()).isEqualTo(200);
            return response.body();
        }
    }
}
