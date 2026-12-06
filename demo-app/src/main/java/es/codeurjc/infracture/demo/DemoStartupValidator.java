package es.codeurjc.infracture.demo;

import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

// Always loads regardless of APP_ROLE so misconfigured containers fail fast on startup instead of running healthy
// with no active role. HTTP-specific mode/dependency checks stay in DemoController when APP_ROLE=http.
@Component
public class DemoStartupValidator {

    public DemoStartupValidator(Environment environment) {
        validate(
                environment.getProperty("APP_ROLE"),
                environment.getProperty("APP_MODE"),
                environment.getProperty("QUEUE_URL"),
                environment.getProperty("PROCESSING_MS"),
                environment.getProperty("FAILURE_PERCENT"),
                environment.getProperty("MAX_ATTEMPTS"));
    }

    static void validate(
            String role,
            String mode,
            String queueUrl,
            String processingMs,
            String failurePercent,
            String maxAttempts) {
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
        parseBounded("FAILURE_PERCENT", failurePercent, 0, TaskTopology.MIN_FAILURE_PERCENT,
                TaskTopology.MAX_FAILURE_PERCENT);
        parseBounded("MAX_ATTEMPTS", maxAttempts, 3, TaskTopology.MIN_MAX_ATTEMPTS, TaskTopology.MAX_MAX_ATTEMPTS);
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
