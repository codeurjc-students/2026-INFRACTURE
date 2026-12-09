package es.codeurjc.infracture.execution.api;

import java.time.Instant;

// Retention window and purge status per evidence category.
// expiredAt is set only when rows for that category were actually purged past the deadline,
// so expired evidence stays distinct from evidence that was never collected.
public record ExecutionEvidenceDTO(Category logs, Category events, Category metrics) {

    public record Category(long retentionDays, Instant expiredAt) {
    }
}
