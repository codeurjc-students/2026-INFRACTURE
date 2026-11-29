package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

// CACHE_ASIDE against real PostgreSQL and authenticated Redis configured like the execution plan.
@SpringBootTest(properties = {
        "APP_ROLE=http", "APP_MODE=CACHE_ASIDE", "COMPONENT_NAME=orders-api", "RESPONSE_DELAY_MS=0",
        "CACHE_TTL_SECONDS=60" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@Testcontainers
class CacheAsideTests {

    private static final String REDIS_PASSWORD = "test-hmac-secret-value";

    @Container
    static final PostgreSQLContainer DATABASE = new PostgreSQLContainer("postgres:18.7-alpine");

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
        registry.add("DATABASE_URL", () -> DATABASE.getJdbcUrl().substring("jdbc:".length()));
        registry.add("DATABASE_USER", DATABASE::getUsername);
        registry.add("DATABASE_PASSWORD", DATABASE::getPassword);
        registry.add("CACHE_URL", () -> "redis://" + REDIS.getHost() + ":" + REDIS.getMappedPort(6379));
        registry.add("CACHE_PASSWORD", () -> REDIS_PASSWORD);
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private StringRedisTemplate redis;

    @Autowired
    private ItemCache cache;

    @Test
    void rejectsUnauthenticatedRedisConnections() {
        RedisStandaloneConfiguration noAuth = new RedisStandaloneConfiguration(REDIS.getHost(),
                REDIS.getMappedPort(6379));
        LettuceConnectionFactory factory = new LettuceConnectionFactory(noAuth,
                LettuceClientConfiguration.builder().commandTimeout(Duration.ofSeconds(1)).build());
        factory.afterPropertiesSet();
        try {
            assertThatThrownBy(() -> factory.getConnection().ping()).hasStackTraceContaining("NOAUTH");
        } finally {
            factory.destroy();
        }
    }

    @Test
    void populatesCacheOnMissAndServesSubsequentReadsFromRedisWithoutQueryingPostgresql() throws Exception {
        String before = scrape();
        double hitsBefore = counter(before, "infracture_cache_hits_total");
        double missesBefore = counter(before, "infracture_cache_misses_total");
        double queriesBefore = counter(before, "infracture_database_queries_total");

        mvc.perform(get("/items/7")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "MISS"))
                .andExpect(jsonPath("$.name").value("item-007"))
                .andExpect(jsonPath("$.version").value(1));

        mvc.perform(get("/items/7")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "HIT"))
                .andExpect(jsonPath("$.name").value("item-007"))
                .andExpect(jsonPath("$.version").value(1));

        String after = scrape();
        assertThat(counter(after, "infracture_cache_misses_total")).isEqualTo(missesBefore + 1.0);
        assertThat(counter(after, "infracture_cache_hits_total")).isEqualTo(hitsBefore + 1.0);
        assertThat(counter(after, "infracture_database_queries_total")).isEqualTo(queriesBefore + 1.0);
    }

    @Test
    void invalidatesCacheOnUpdateSoStaleCopiesAreNeverServed() throws Exception {
        mvc.perform(get("/items/12")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "MISS"));
        mvc.perform(get("/items/12")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "HIT"))
                .andExpect(jsonPath("$.version").value(1));

        mvc.perform(put("/items/12").contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"updated-12\",\"quantity\":42}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("updated-12"))
                .andExpect(jsonPath("$.version").value(2));

        mvc.perform(get("/items/12")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "MISS"))
                .andExpect(jsonPath("$.name").value("updated-12"))
                .andExpect(jsonPath("$.version").value(2));
        mvc.perform(get("/items/12")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "HIT"))
                .andExpect(jsonPath("$.name").value("updated-12"))
                .andExpect(jsonPath("$.version").value(2));
    }

    @Test
    void createsInOriginAndDoesNotCacheNotFound() throws Exception {
        String location = mvc.perform(post("/items").contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"fresh\",\"quantity\":3}"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getHeader("Location");

        mvc.perform(get(location)).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "MISS"))
                .andExpect(jsonPath("$.name").value("fresh"));
        mvc.perform(get(location)).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "HIT"))
                .andExpect(jsonPath("$.name").value("fresh"));

        mvc.perform(get("/items/999999")).andExpect(status().isNotFound());
        assertThat(redis.hasKey(cache.key(999999))).isFalse();
    }

    @Test
    void recoversFromCorruptCachePayloadByBypassingToOriginAndRepairingTheKey() throws Exception {
        String before = scrape();
        double hitsBefore = counter(before, "infracture_cache_hits_total");
        double missesBefore = counter(before, "infracture_cache_misses_total");
        double errorsBefore = counter(before, "infracture_cache_errors_total");

        redis.opsForValue().set(cache.key(20), "{not valid json");

        mvc.perform(get("/items/20")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "BYPASS"))
                .andExpect(jsonPath("$.name").value("item-020"));

        String after = scrape();
        assertThat(counter(after, "infracture_cache_errors_total")).isEqualTo(errorsBefore + 1.0);
        assertThat(counter(after, "infracture_cache_hits_total")).isEqualTo(hitsBefore);
        assertThat(counter(after, "infracture_cache_misses_total")).isEqualTo(missesBefore);

        // The repaired value is now served as a normal HIT.
        mvc.perform(get("/items/20")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "HIT"))
                .andExpect(jsonPath("$.name").value("item-020"));
    }

    @Test
    void includesBothDatabaseAndRedisInHealthAndAnswersRootEndpoint() throws Exception {
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components.db.status").value("UP"))
                .andExpect(jsonPath("$.components.redis.status").value("UP"));
        mvc.perform(get("/")).andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("CACHE_ASIDE"))
                .andExpect(jsonPath("$.items").isNumber());
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private static double counter(String body, String name) {
        return PrometheusText.counter(body, name).orElseThrow();
    }
}
