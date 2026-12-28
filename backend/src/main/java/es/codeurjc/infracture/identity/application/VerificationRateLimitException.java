package es.codeurjc.infracture.identity.application;

import java.time.Duration;
import java.time.Instant;

public class VerificationRateLimitException extends RuntimeException {

    private final long retryAfterSeconds;

    public VerificationRateLimitException(String message, Instant availableAt, Instant now) {
        super(message);
        this.retryAfterSeconds = computeRemainingSeconds(availableAt, now);
    }

    public long getRetryAfterSeconds() {
        return retryAfterSeconds;
    }

    static long computeRemainingSeconds(Instant target, Instant now) {
        if (target == null || !target.isAfter(now)) {
            return 0L;
        }
        long millis = Duration.between(now, target).toMillis();
        return Math.max(1L, (millis + 999L) / 1000L);
    }
}
