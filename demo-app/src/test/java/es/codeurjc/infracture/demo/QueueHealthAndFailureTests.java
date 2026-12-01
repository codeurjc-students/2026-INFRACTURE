package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

// Once RabbitMQ stops, /health reports DOWN and POST /tasks fails with 503 problem+json without leaking secrets.
@SpringBootTest(properties = {
        "APP_ROLE=http", "APP_MODE=QUEUE_PRODUCER", "COMPONENT_NAME=orders-api", "RESPONSE_DELAY_MS=0" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@DirtiesContext
@Testcontainers
class QueueHealthAndFailureTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "test-hmac-secret-value";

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

    @Test
    void reportsDownAndRejectsTaskPublicationWith503WhenRabbitmqStops() throws Exception {
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.components.rabbit.status").value("UP"));

        String before = scrape();
        double publishedBefore = PrometheusText.counter(before, "infracture_tasks_published_total").orElseThrow();
        double failedBefore = PrometheusText.counter(before, "infracture_tasks_publish_failed_total").orElseThrow();

        RABBITMQ.stop();

        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.components.rabbit.status").value("DOWN"));

        String errorBody = mvc.perform(post("/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workMs\":50}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andReturn().getResponse().getContentAsString();
        assertThat(errorBody).doesNotContain(RABBIT_PASSWORD);

        String after = scrape();
        assertThat(PrometheusText.counter(after, "infracture_tasks_published_total")).hasValue(publishedBefore);
        assertThat(PrometheusText.counter(after, "infracture_tasks_publish_failed_total"))
                .hasValue(failedBefore + 1.0);
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }
}
