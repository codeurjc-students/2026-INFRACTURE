package es.codeurjc.infracture.demo;

import io.lettuce.core.ClientOptions;
import io.lettuce.core.SocketOptions;
import jakarta.annotation.PostConstruct;
import java.net.URI;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionCommands;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.RedisPassword;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import tools.jackson.databind.json.JsonMapper;

// Configures the Worker's optional Redis result store when RESULT_URL uses redis://.
// REJECT_COMMANDS prevents disconnected writes from queueing and applying silently after being reported as failed.
// Exposing LettuceConnectionFactory activates Actuator's redis health indicator without activating HTTP ItemCache beans.
@Configuration
@ConditionalOnExpression("'${APP_ROLE:}' == 'worker' && '${RESULT_URL:}'.startsWith('redis://')")
public class WorkerRedisResultConfiguration {

    private static final Duration COMMAND_TIMEOUT = Duration.ofMillis(1000);
    private static final int DEFAULT_PORT = 6379;

    @Bean
    public LettuceConnectionFactory workerResultRedisConnectionFactory(
            @Value("${RESULT_URL}") String url,
            @Value("${RESULT_PASSWORD:}") String password) {
        URI uri = URI.create(url);
        if (!"redis".equals(uri.getScheme()) || uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalStateException("RESULT_URL must start with redis:// and include a host");
        }
        int port = uri.getPort() > 0 ? uri.getPort() : DEFAULT_PORT;
        RedisStandaloneConfiguration server = new RedisStandaloneConfiguration(uri.getHost(), port);
        if (!password.isEmpty()) {
            server.setPassword(RedisPassword.of(password));
        }
        ClientOptions clientOptions = ClientOptions.builder()
                .socketOptions(SocketOptions.builder().connectTimeout(COMMAND_TIMEOUT).build())
                .disconnectedBehavior(ClientOptions.DisconnectedBehavior.REJECT_COMMANDS)
                .build();
        LettuceClientConfiguration client = LettuceClientConfiguration.builder()
                .clientOptions(clientOptions)
                .commandTimeout(COMMAND_TIMEOUT)
                .shutdownTimeout(Duration.ZERO)
                .build();
        return new LettuceConnectionFactory(server, client);
    }

    @Bean
    public StringRedisTemplate workerResultRedisTemplate(RedisConnectionFactory connectionFactory) {
        return new StringRedisTemplate(connectionFactory);
    }

    @Bean
    public RedisWorkerResultStore workerResultStore(
            StringRedisTemplate redis,
            JsonMapper jsonMapper,
            @Value("${RESULT_TTL_SECONDS:1800}") long ttlSeconds) {
        return new RedisWorkerResultStore(redis, jsonMapper, ttlSeconds);
    }

    public static class RedisWorkerResultStore implements WorkerResultStore {

        private final StringRedisTemplate redis;
        private final JsonMapper jsonMapper;
        private final Duration ttl;

        public RedisWorkerResultStore(StringRedisTemplate redis, JsonMapper jsonMapper, long ttlSeconds) {
            if (ttlSeconds <= 0) {
                throw new IllegalStateException("RESULT_TTL_SECONDS must be positive");
            }
            this.redis = redis;
            this.jsonMapper = jsonMapper;
            this.ttl = Duration.ofSeconds(ttlSeconds);
        }

        // Fail fast on unreachable or misauthenticated Redis before RabbitMQ consumption begins.
        @PostConstruct
        void verifyConnection() {
            String pong = redis.execute((RedisCallback<String>) RedisConnectionCommands::ping);
            if (!"PONG".equalsIgnoreCase(pong)) {
                throw new IllegalStateException("Redis result store did not answer PONG");
            }
        }

        // Controlled SET NX EX under result:{taskId} avoids colliding with CACHE_ASIDE item:<host>:<id> keys
        // and stays compatible with volatile-lru without arbitrary Redis commands.
        @Override
        public boolean save(TaskResult result) {
            String payload = jsonMapper.writeValueAsString(result);
            Boolean written = redis.opsForValue().setIfAbsent(key(result.taskId()), payload, ttl);
            return Boolean.TRUE.equals(written);
        }

        static String key(String taskId) {
            return "result:" + taskId;
        }
    }
}
