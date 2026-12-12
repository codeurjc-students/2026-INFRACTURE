package es.codeurjc.infracture.demo;

import java.net.URI;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

// Always loads regardless of APP_ROLE so misconfigured containers fail fast on startup instead of running healthy
// with no active role. HTTP-specific mode/dependency checks stay in DemoController when APP_ROLE=http.
@Component
public class DemoStartupValidator {

    static final int DEFAULT_RESULT_TTL_SECONDS = 1800;
    private static final int MIN_RESULT_TTL_SECONDS = 1;
    private static final int MAX_RESULT_TTL_SECONDS = 86_400;

    public DemoStartupValidator(Environment environment) {
        validate(
                environment.getProperty("APP_ROLE"),
                environment.getProperty("APP_MODE"),
                environment.getProperty("QUEUE_URL"),
                environment.getProperty("PROCESSING_MS"),
                environment.getProperty("CONCURRENCY"),
                environment.getProperty("FAILURE_PERCENT"),
                environment.getProperty("MAX_ATTEMPTS"),
                environment.getProperty("RESULT_URL"),
                environment.getProperty("RESULT_USER"),
                environment.getProperty("RESULT_TTL_SECONDS"),
                environment.getProperty("RESULT_QUERY_DELAY_MS"));
    }

    static void validate(
            String role,
            String mode,
            String queueUrl,
            String processingMs,
            String failurePercent,
            String maxAttempts) {
        validate(role, mode, queueUrl, processingMs, null, failurePercent, maxAttempts, null, null, null, null);
    }

    static void validate(
            String role,
            String mode,
            String queueUrl,
            String processingMs,
            String failurePercent,
            String maxAttempts,
            String resultUrl,
            String resultUser,
            String resultTtlSeconds) {
        validate(role, mode, queueUrl, processingMs, null, failurePercent, maxAttempts, resultUrl, resultUser,
                resultTtlSeconds, null);
    }

    static void validate(
            String role,
            String mode,
            String queueUrl,
            String processingMs,
            String concurrency,
            String failurePercent,
            String maxAttempts,
            String resultUrl,
            String resultUser,
            String resultTtlSeconds,
            String resultQueryDelayMs) {
        if ("http".equals(role)) {
            return;
        }
        if (!"worker".equals(role)) {
            throw new IllegalStateException(
                    "Unsupported APP_ROLE=%s; this image supports http or worker".formatted(role));
        }
        if (!"CONSUMER".equals(mode)) {
            throw new IllegalStateException(
                    "Unsupported APP_ROLE=worker APP_MODE=%s; worker supports CONSUMER".formatted(mode));
        }
        if (queueUrl == null || queueUrl.isBlank()) {
            throw new IllegalStateException("Worker CONSUMER requires QUEUE_URL");
        }
        parseBounded("PROCESSING_MS", processingMs, 100, TaskTopology.MIN_PROCESSING_MS,
                TaskTopology.MAX_PROCESSING_MS);
        parseBounded("CONCURRENCY", concurrency, 1, TaskTopology.MIN_CONCURRENCY, TaskTopology.MAX_CONCURRENCY);
        parseBounded("FAILURE_PERCENT", failurePercent, 0, TaskTopology.MIN_FAILURE_PERCENT,
                TaskTopology.MAX_FAILURE_PERCENT);
        parseBounded("MAX_ATTEMPTS", maxAttempts, 3, TaskTopology.MIN_MAX_ATTEMPTS, TaskTopology.MAX_MAX_ATTEMPTS);
        validateResultDestination(resultUrl, resultUser, resultTtlSeconds, resultQueryDelayMs);
    }

    private static void validateResultDestination(String resultUrl, String resultUser, String resultTtlSeconds,
            String resultQueryDelayMs) {
        if (resultUrl == null || resultUrl.isBlank()) {
            return;
        }
        URI uri;
        try {
            uri = URI.create(resultUrl.trim());
        } catch (IllegalArgumentException ex) {
            throw new IllegalStateException("RESULT_URL must be a valid postgresql:// or redis:// URI");
        }
        String scheme = uri.getScheme();
        if (uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalStateException("RESULT_URL must include a host");
        }
        if ("postgresql".equals(scheme)) {
            if (uri.getPath() == null || uri.getPath().length() <= 1) {
                throw new IllegalStateException("RESULT_URL for PostgreSQL must include a database name");
            }
            if (resultUser == null || resultUser.isBlank()) {
                throw new IllegalStateException("Worker PostgreSQL result store requires RESULT_USER");
            }
            parseBounded("RESULT_QUERY_DELAY_MS", resultQueryDelayMs, 0, TaskTopology.MIN_QUERY_DELAY_MS,
                    TaskTopology.MAX_QUERY_DELAY_MS);
            return;
        }
        if ("redis".equals(scheme)) {
            parseBounded("RESULT_TTL_SECONDS", resultTtlSeconds, DEFAULT_RESULT_TTL_SECONDS, MIN_RESULT_TTL_SECONDS,
                    MAX_RESULT_TTL_SECONDS);
            return;
        }
        throw new IllegalStateException("Unsupported RESULT_URL scheme; worker supports postgresql:// or redis://");
    }

    private static void parseBounded(String name, String raw, int defaultValue, int min, int max) {
        int value;
        if (raw == null || raw.isBlank()) {
            value = defaultValue;
        } else {
            try {
                value = Integer.parseInt(raw.trim());
            } catch (NumberFormatException ex) {
                throw new IllegalStateException("%s must be an integer between %d and %d".formatted(name, min, max),
                        ex);
            }
        }
        if (value < min || value > max) {
            throw new IllegalStateException("%s must be between %d and %d".formatted(name, min, max));
        }
    }
}
