package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

// Once Redis goes away, /health reports DOWN, reads bypass to PostgreSQL counting only cache_errors,
// and updates fail with 503 without mutating PostgreSQL so no stale copies can survive.
@SpringBootTest(properties = {
        "APP_ROLE=http", "APP_MODE=CACHE_ASIDE", "COMPONENT_NAME=orders-api", "RESPONSE_DELAY_MS=0",
        "CACHE_TTL_SECONDS=60" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
@DirtiesContext
@Testcontainers
class CacheHealthAndFailureTests {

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
    private ItemStore store;

    @Test
    void reportsDownBypassesReadsAndBlocksUpdatesWhenRedisStops() throws Exception {
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.components.redis.status").value("UP"));

        String before = scrape();
        double hitsBefore = counter(before, "infracture_cache_hits_total");
        double missesBefore = counter(before, "infracture_cache_misses_total");
        double errorsBefore = counter(before, "infracture_cache_errors_total");
        double queriesBefore = counter(before, "infracture_database_queries_total");

        REDIS.stop();

        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.components.redis.status").value("DOWN"));

        // Read falls back to PostgreSQL, counting cache_errors and database_queries, never hits or misses.
        mvc.perform(get("/items/1")).andExpect(status().isOk())
                .andExpect(header().string(ItemController.CACHE_HEADER, "BYPASS"))
                .andExpect(jsonPath("$.name").value("item-001"))
                .andExpect(jsonPath("$.version").value(1));

        // Update aborts before touching PostgreSQL when pre-write invalidation fails.
        mvc.perform(put("/items/1").contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"should-not-write\",\"quantity\":99}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));

        String after = scrape();
        assertThat(counter(after, "infracture_cache_hits_total")).isEqualTo(hitsBefore);
        assertThat(counter(after, "infracture_cache_misses_total")).isEqualTo(missesBefore);
        assertThat(counter(after, "infracture_cache_errors_total")).isEqualTo(errorsBefore + 2.0);
        assertThat(counter(after, "infracture_database_queries_total")).isEqualTo(queriesBefore + 1.0);

        // Origin remains untouched at version 1.
        assertThat(store.find(1)).hasValueSatisfying(item -> {
            assertThat(item.name()).isEqualTo("item-001");
            assertThat(item.version()).isEqualTo(1);
        });
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private static double counter(String body, String name) {
        return PrometheusText.counter(body, name).orElseThrow();
    }
}
