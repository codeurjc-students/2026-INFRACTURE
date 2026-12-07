package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.fail;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.codeurjc.infracture.demo.TaskTopology.TaskMessage;
import es.codeurjc.infracture.demo.WorkerResultStore.TaskResult;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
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
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

// Worker CONSUMER with temporary authenticated Redis result store: verifies controlled result:{taskId} keys
// with 30-min TTL, non-collision with CACHE_ASIDE item:* keys, idempotent SET NX, bounded retries on Redis
// failure without false success, and /health DOWN once Redis stops.
@SpringBootTest(properties = {
        "APP_ROLE=worker", "APP_MODE=CONSUMER", "COMPONENT_NAME=redis-worker",
        "PROCESSING_MS=10", "FAILURE_PERCENT=0", "MAX_ATTEMPTS=2", "RESULT_TTL_SECONDS=1800" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@DirtiesContext
@Testcontainers
class WorkerRedisResultTests {

    private static final String RABBIT_USER = "app";
    private static final String RABBIT_PASSWORD = "worker-redis-rabbit-secret";
    private static final String REDIS_PASSWORD = "worker-redis-store-secret";

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> RABBITMQ = new GenericContainer<>("rabbitmq:4-management-alpine")
            .withExposedPorts(5672)
            .withEnv("RABBITMQ_DEFAULT_USER", RABBIT_USER)
            .withEnv("RABBITMQ_DEFAULT_PASS", RABBIT_PASSWORD)
            .withEnv("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", "-rabbit vm_memory_high_watermark {absolute,\"288MiB\"}")
            .waitingFor(Wait.forListeningPort().withStartupTimeout(Duration.ofSeconds(60)));

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:8-alpine")
            .withExposedPorts(6379)
            .withEnv("REDISCLI_AUTH", REDIS_PASSWORD)
            .withCommand("sh", "-c",
                    "exec redis-server --save '' --appendonly no --maxmemory 64mb --maxmemory-policy volatile-lru "
                            + "--requirepass \"$REDISCLI_AUTH\"");

    @DynamicPropertySource
    static void dependencies(DynamicPropertyRegistry registry) {
        registry.add("QUEUE_URL", () -> "amqp://" + RABBITMQ.getHost() + ":" + RABBITMQ.getMappedPort(5672));
        registry.add("QUEUE_USER", () -> RABBIT_USER);
        registry.add("QUEUE_PASSWORD", () -> RABBIT_PASSWORD);
        registry.add("RESULT_URL", () -> "redis://" + REDIS.getHost() + ":" + REDIS.getMappedPort(6379));
        registry.add("RESULT_PASSWORD", () -> REDIS_PASSWORD);
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private RabbitTemplate template;

    @Autowired
    private RabbitAdmin admin;

    @Autowired
    private StringRedisTemplate redis;

    @Autowired
    private JsonMapper json;

    @Test
    void persistsResultKeysWithTtlAndTransitionsToRetriesAndHealthDownWhenRedisStops() throws Exception {
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components.rabbit.status").value("UP"))
                .andExpect(jsonPath("$.components.workerConsumer.status").value("UP"))
                .andExpect(jsonPath("$.components.redis.status").value("UP"));

        // HTTP endpoints and ItemCache stay inactive in worker role.
        mvc.perform(get("/")).andExpect(status().isNotFound());
        mvc.perform(get("/items/1")).andExpect(status().isNotFound());
        mvc.perform(post("/tasks")).andExpect(status().isNotFound());

        // Temporary Redis rejects unauthenticated access.
        RedisStandaloneConfiguration noAuth = new RedisStandaloneConfiguration(REDIS.getHost(),
                REDIS.getMappedPort(6379));
        LettuceConnectionFactory unauthenticated = new LettuceConnectionFactory(noAuth,
                LettuceClientConfiguration.builder().commandTimeout(Duration.ofSeconds(1)).build());
        unauthenticated.afterPropertiesSet();
        try {
            assertThatThrownBy(() -> unauthenticated.getConnection().ping()).hasStackTraceContaining("NOAUTH");
        } finally {
            unauthenticated.destroy();
        }

        // Pre-existing CACHE_ASIDE item key in a shared Redis remains untouched.
        redis.opsForValue().set("item:c-shared-db:1", "{\"id\":1}", Duration.ofSeconds(60));

        publishTask("redis-task-1", 1L);
        publishTask("redis-task-2", null);
        publishTask("redis-task-1", 1L);

        awaitCounter("infracture_worker_tasks_completed_total", 3.0);

        String rawFirst = redis.opsForValue().get("result:redis-task-1");
        assertThat(rawFirst).isNotNull();
        TaskResult first = json.readValue(rawFirst, TaskResult.class);
        assertThat(first.taskId()).isEqualTo("redis-task-1");
        assertThat(first.sequence()).isEqualTo(1L);
        assertThat(first.worker()).isEqualTo("redis-worker");
        assertThat(first.attempts()).isEqualTo(1);
        assertThat(first.processedAt()).isNotNull();

        Long ttlFirst = redis.getExpire("result:redis-task-1", TimeUnit.SECONDS);
        assertThat(ttlFirst).isNotNull().isBetween(1700L, 1800L);

        String rawSecond = redis.opsForValue().get("result:redis-task-2");
        assertThat(rawSecond).isNotNull();
        TaskResult second = json.readValue(rawSecond, TaskResult.class);
        assertThat(second.sequence()).isNull();
        assertThat(redis.opsForValue().get("item:c-shared-db:1")).isEqualTo("{\"id\":1}");

        String metrics = scrape();
        assertThat(PrometheusText.counter(metrics, "infracture_worker_results_written_total")).hasValue(2.0);
        assertThat(PrometheusText.counter(metrics, "infracture_worker_results_write_failed_total")).hasValue(0.0);
        assertThat(PrometheusText.counter(metrics, "infracture_worker_tasks_completed_total")).hasValue(3.0);
        assertThat(PrometheusText.counter(metrics, "infracture_cache_hits_total")).isEmpty();
        assertThat(admin.getQueueInfo(TaskTopology.TASKS_QUEUE).getMessageCount()).isZero();
        assertThat(admin.getQueueInfo(TaskTopology.FAILED_QUEUE).getMessageCount()).isZero();

        // Stop Redis: /health reports DOWN and new tasks enter bounded retries -> infracture.tasks.failed.
        REDIS.stop();

        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.components.redis.status").value("DOWN"));

        publishTask("redis-task-down", 50L);

        awaitCounter("infracture_worker_tasks_failed_total", 1.0);

        String afterFailure = scrape();
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_tasks_completed_total")).hasValue(3.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_tasks_retried_total")).hasValue(1.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_tasks_failed_total")).hasValue(1.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_results_written_total")).hasValue(2.0);
        assertThat(PrometheusText.counter(afterFailure, "infracture_worker_results_write_failed_total")).hasValue(2.0);

        Message failed = template.receive(TaskTopology.FAILED_QUEUE, 3000);
        assertThat(failed).isNotNull();
        assertThat(failed.getMessageProperties().getMessageId()).isEqualTo("redis-task-down");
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
