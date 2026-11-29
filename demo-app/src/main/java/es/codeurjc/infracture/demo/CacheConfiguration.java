package es.codeurjc.infracture.demo;

import java.net.URI;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.RedisPassword;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

// The experiment's Redis, active whenever CACHE_URL is provided. The plan gives its address in CACHE_URL
// and its temporary password in CACHE_PASSWORD. Actuator's Redis health indicator checks this connection.
@Configuration
@ConditionalOnProperty(name = "CACHE_URL")
public class CacheConfiguration {

    // Shorter than the container healthcheck timeout (2s), so /health answers DOWN before timing out.
    private static final Duration COMMAND_TIMEOUT = Duration.ofMillis(1000);
    private static final int DEFAULT_PORT = 6379;

    @Bean
    public LettuceConnectionFactory redisConnectionFactory(
            @Value("${CACHE_URL}") String url,
            @Value("${CACHE_PASSWORD:}") String password) {
        URI uri = URI.create(url);
        if (!"redis".equals(uri.getScheme()) || uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalStateException("CACHE_URL must start with redis:// and include a host");
        }
        int port = uri.getPort() > 0 ? uri.getPort() : DEFAULT_PORT;
        RedisStandaloneConfiguration server = new RedisStandaloneConfiguration(uri.getHost(), port);
        if (!password.isEmpty()) {
            server.setPassword(RedisPassword.of(password));
        }
        LettuceClientConfiguration client = LettuceClientConfiguration.builder()
                .commandTimeout(COMMAND_TIMEOUT)
                .shutdownTimeout(Duration.ZERO)
                .build();
        return new LettuceConnectionFactory(server, client);
    }

    @Bean
    public StringRedisTemplate stringRedisTemplate(RedisConnectionFactory connectionFactory) {
        return new StringRedisTemplate(connectionFactory);
    }
}
