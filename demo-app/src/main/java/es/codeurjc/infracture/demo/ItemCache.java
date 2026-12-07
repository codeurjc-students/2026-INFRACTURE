package es.codeurjc.infracture.demo;

import es.codeurjc.infracture.demo.ItemStore.Item;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.net.URI;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

// Cache-aside access to Redis for items. Keys are namespaced by the PostgreSQL host so two CACHE_ASIDE
// services sharing a Redis against different databases never serve each other's items.
@Component
@ConditionalOnExpression("!'${CACHE_URL:}'.isEmpty() && '${APP_ROLE:}' == 'http'")
public class ItemCache {

    private static final Logger log = LoggerFactory.getLogger(ItemCache.class);

    private final StringRedisTemplate redis;
    private final JsonMapper jsonMapper;
    private final String namespace;
    private final Duration ttl;
    private final Counter hits;
    private final Counter misses;
    private final Counter errors;

    public ItemCache(
            StringRedisTemplate redis,
            JsonMapper jsonMapper,
            MeterRegistry registry,
            @Value("${DATABASE_URL}") String databaseUrl,
            @Value("${CACHE_TTL_SECONDS}") long ttlSeconds) {
        if (ttlSeconds <= 0) {
            throw new IllegalStateException("CACHE_TTL_SECONDS must be positive");
        }
        String host = URI.create(databaseUrl).getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalStateException("DATABASE_URL must include a host");
        }
        this.redis = redis;
        this.jsonMapper = jsonMapper;
        this.namespace = host;
        this.ttl = Duration.ofSeconds(ttlSeconds);
        this.hits = Counter.builder("infracture.cache.hits").register(registry);
        this.misses = Counter.builder("infracture.cache.misses").register(registry);
        this.errors = Counter.builder("infracture.cache.errors").register(registry);
    }

    public ReadResult get(long id) {
        String key = key(id);
        String raw;
        try {
            raw = redis.opsForValue().get(key);
        } catch (RuntimeException ex) {
            errors.increment();
            log.warn("Cache read failed for {}: {}", key, ex.getMessage());
            return ReadResult.bypass();
        }
        if (raw == null) {
            misses.increment();
            return ReadResult.miss();
        }
        try {
            Item item = jsonMapper.readValue(raw, Item.class);
            hits.increment();
            return ReadResult.hit(item);
        } catch (JacksonException ex) {
            errors.increment();
            log.warn("Corrupt cache payload for {}: {}", key, ex.getMessage());
            return ReadResult.corrupt();
        }
    }

    public void put(Item item) {
        String key = key(item.id());
        try {
            redis.opsForValue().set(key, jsonMapper.writeValueAsString(item), ttl);
        } catch (RuntimeException ex) {
            errors.increment();
            log.warn("Cache write failed for {}: {}", key, ex.getMessage());
        }
    }

    // First invalidation before updating PostgreSQL: if Redis cannot be reached, abort with 503 so origin
    // stays unchanged and no stale copy is left behind.
    public void evictOrFail(long id) {
        String key = key(id);
        try {
            redis.delete(key);
        } catch (RuntimeException ex) {
            errors.increment();
            log.warn("Pre-write cache invalidation failed for {}: {}", key, ex.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Cache invalidation failed");
        }
    }

    // Second invalidation after updating PostgreSQL to close a concurrent reader filling the cache mid-update.
    public void evictBestEffort(long id) {
        String key = key(id);
        try {
            redis.delete(key);
        } catch (RuntimeException ex) {
            errors.increment();
            log.warn("Post-write cache invalidation failed for {}: {}", key, ex.getMessage());
        }
    }

    String key(long id) {
        return "item:" + namespace + ":" + id;
    }

    public sealed interface ReadResult {

        static ReadResult hit(Item item) {
            return new Hit(item);
        }

        static ReadResult miss() {
            return new Miss();
        }

        static ReadResult bypass() {
            return new Bypass();
        }

        static ReadResult corrupt() {
            return new Corrupt();
        }

        record Hit(Item item) implements ReadResult {
        }

        record Miss() implements ReadResult {
        }

        record Bypass() implements ReadResult {
        }

        record Corrupt() implements ReadResult {
        }
    }
}
