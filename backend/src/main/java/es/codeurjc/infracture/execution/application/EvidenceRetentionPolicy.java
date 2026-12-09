package es.codeurjc.infracture.execution.application;

import java.time.Duration;
import java.util.Objects;

// Configured retention periods for execution evidence, counted from released_at.
// Logs, events and metrics have independent whole-day periods and must never be swapped.
public record EvidenceRetentionPolicy(Duration logs, Duration events, Duration metrics) {

    private static final long SECONDS_PER_DAY = Duration.ofDays(1).toSeconds();

    public static final EvidenceRetentionPolicy DEFAULT = new EvidenceRetentionPolicy(
            Duration.ofDays(7), Duration.ofDays(30), Duration.ofDays(30));

    public EvidenceRetentionPolicy {
        requireWholePositiveDays(logs, "logs");
        requireWholePositiveDays(events, "events");
        requireWholePositiveDays(metrics, "metrics");
    }

    public long logsDays() {
        return logs.toDays();
    }

    public long eventsDays() {
        return events.toDays();
    }

    public long metricsDays() {
        return metrics.toDays();
    }

    private static void requireWholePositiveDays(Duration duration, String name) {
        Objects.requireNonNull(duration, name + " retention must not be null");
        if (duration.isZero() || duration.isNegative()
                || duration.getNano() != 0
                || duration.toSeconds() % SECONDS_PER_DAY != 0) {
            throw new IllegalArgumentException(name + " retention must be a positive whole number of days");
        }
    }
}
