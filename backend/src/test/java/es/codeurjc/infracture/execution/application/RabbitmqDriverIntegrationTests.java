package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.rabbitmq.client.Channel;
import com.rabbitmq.client.Connection;
import com.rabbitmq.client.ConnectionFactory;
import com.rabbitmq.client.DeliverCallback;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Container;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Limits;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Storage;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Wiring;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.awaitility.core.ConditionFactory;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Testcontainers;

// Verifies RabbitmqDriver's declared Prometheus series against a real RabbitMQ broker using CounterScraper.
@Testcontainers
class RabbitmqDriverIntegrationTests {

    private static final String USER = "app";
    private static final String PASSWORD = "test-broker-password";

    @org.testcontainers.junit.jupiter.Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> RABBITMQ = new GenericContainer<>("rabbitmq:4-management-alpine")
            .withExposedPorts(5672, 15692)
            .withEnv("RABBITMQ_DEFAULT_USER", USER)
            .withEnv("RABBITMQ_DEFAULT_PASS", PASSWORD)
            .withEnv("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", RabbitmqDriver.MEMORY_WATERMARK_ERL_ARGS)
            .waitingFor(Wait.forListeningPorts(5672, 15692).withStartupTimeout(Duration.ofSeconds(60)));

    @Test
    void publishedCounterPersistsAfterProducerDisconnects() throws Exception {
        String queue = "infracture.tasks.published";
        int messageCount = 5;
        ExecutionPlan plan = driverPlan();
        UUID brokerKey = plan.nodes().getFirst().key();

        double before = scrape(plan, brokerKey).getOrDefault("messages_published", 0.0);

        // Publish with confirms and close the producer connection completely.
        try (Connection producer = connectionFactory().newConnection(); Channel channel = producer.createChannel()) {
            channel.queueDeclare(queue, true, false, false, null);
            channel.confirmSelect();
            for (int i = 0; i < messageCount; i++) {
                channel.basicPublish("", queue, null, ("task-" + i).getBytes(StandardCharsets.UTF_8));
            }
            assertThat(channel.waitForConfirms(5_000L)).isTrue();
        }

        afterStatsFlush().untilAsserted(() -> assertThat(
                scrape(plan, brokerKey).getOrDefault("messages_published", 0.0))
                .as("messages_published must persist after producer disconnects")
                .isGreaterThanOrEqualTo(before + messageCount));
    }

    @Test
    void deliveredCounterCountsManualAckDeliveriesAndPersistsAfterConsumerDisconnects() throws Exception {
        String queue = "infracture.tasks.delivered";
        int messageCount = 5;
        ExecutionPlan plan = driverPlan();
        UUID brokerKey = plan.nodes().getFirst().key();

        double before = scrape(plan, brokerKey).getOrDefault("messages_delivered", 0.0);

        ConnectionFactory factory = connectionFactory();
        try (Connection producer = factory.newConnection(); Channel channel = producer.createChannel()) {
            channel.queueDeclare(queue, true, false, false, null);
            channel.confirmSelect();
            for (int i = 0; i < messageCount; i++) {
                channel.basicPublish("", queue, null, ("task-" + i).getBytes(StandardCharsets.UTF_8));
            }
            assertThat(channel.waitForConfirms(5_000L)).isTrue();
        }

        // Consume with manual ACK (autoAck = false), acknowledge every delivery, then disconnect.
        CountDownLatch consumed = new CountDownLatch(messageCount);
        try (Connection consumer = factory.newConnection(); Channel channel = consumer.createChannel()) {
            DeliverCallback deliverCallback = (_, delivery) -> {
                channel.basicAck(delivery.getEnvelope().getDeliveryTag(), false);
                consumed.countDown();
            };
            channel.basicConsume(queue, false, deliverCallback, _ -> {});
            assertThat(consumed.await(10, TimeUnit.SECONDS)).isTrue();
        }

        afterStatsFlush().untilAsserted(() -> assertThat(
                scrape(plan, brokerKey).getOrDefault("messages_delivered", 0.0))
                .as("messages_delivered must count manual-ACK deliveries and persist after disconnect")
                .isGreaterThanOrEqualTo(before + messageCount));
    }

    // RabbitMQ flushes its coarse statistics every 5 s. The first reading comes after one flush, so the counter
    // really outlived the connection, and a busy machine gets more of them.
    private static ConditionFactory afterStatsFlush() {
        return await().pollDelay(Duration.ofSeconds(6)).pollInterval(Duration.ofSeconds(1))
                .atMost(Duration.ofSeconds(30));
    }

    private static ConnectionFactory connectionFactory() {
        ConnectionFactory factory = new ConnectionFactory();
        factory.setHost(RABBITMQ.getHost());
        factory.setPort(RABBITMQ.getMappedPort(5672));
        factory.setUsername(USER);
        factory.setPassword(PASSWORD);
        return factory;
    }

    private static Map<String, Double> scrape(ExecutionPlan plan, UUID brokerKey) {
        CounterScraper scraper = new CounterScraper(Duration.ofSeconds(5));
        try {
            Map<String, Double> readings = scraper.scrape(plan).get(brokerKey);
            assertThat(readings).isNotNull();
            return readings;
        } finally {
            scraper.close();
        }
    }

    private static ExecutionPlan driverPlan() {
        RabbitmqDriver driver = new RabbitmqDriver("rabbitmq:4-management-alpine");
        ExecutedComponent component = PlanCompilerTests.queueProducerExecution(99L).getComponents().stream()
                .filter(c -> c.getType() == ComponentType.RABBITMQ)
                .findFirst()
                .orElseThrow();
        Counters declared = driver.counters("c-broker", component, Map.of());
        URI mappedEndpoint = URI.create(
                "http://" + RABBITMQ.getHost() + ":" + RABBITMQ.getMappedPort(15692) + "/metrics");
        Node node = new Node(component.getKey(), "c-" + component.getKey(),
                new Container("rabbitmq:4-management-alpine", null, new RunAs(100, 101),
                        List.of(Storage.persistent("/var/lib/rabbitmq"))),
                new Wiring(Map.of(), Map.of(), List.of()),
                new CommandProbe(RabbitmqDriver.HEALTH_COMMAND, 3, 5, 15, 60),
                null, new Counters(mappedEndpoint, declared.series()), new Limits(0.5, 384L << 20, 200));
        return new ExecutionPlan("test-rabbitmq-metrics", Map.of(), List.of(node), null);
    }
}
