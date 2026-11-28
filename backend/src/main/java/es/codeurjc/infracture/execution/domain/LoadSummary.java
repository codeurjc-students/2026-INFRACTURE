package es.codeurjc.infracture.execution.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import java.util.Map;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

// What k6 reported for the whole load, aggregated: never one row per request. A value k6 did not report
// stays null instead of becoming 0. operations is null for profiles without a per-operation breakdown.
@Embeddable
public record LoadSummary(
        Long requests,
        @Column(name = "failed_requests") Long failedRequests,
        @Column(name = "dropped_iterations") Long droppedIterations,
        @Column(name = "average_latency_ms") Double averageLatencyMs,
        @Column(name = "p95_latency_ms") Double p95LatencyMs,
        @Column(name = "operation_summaries") @JdbcTypeCode(SqlTypes.JSON) Map<String, OperationSummary> operations) {

    public record OperationSummary(
            Long requests,
            Long failedRequests,
            Double averageLatencyMs,
            Double p95LatencyMs) {
    }
}
