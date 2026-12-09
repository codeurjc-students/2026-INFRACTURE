package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.domain.Outcome;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.domain.StopCause;
import java.time.Instant;

// One row in the owner's paginated execution history.
public record ExecutionSummaryDTO(
        Long id,
        Long projectId,
        String projectName,
        Long scenarioId,
        String scenarioName,
        int scenarioRevision,
        Phase phase,
        StopCause stopCause,
        Outcome outcome,
        String failureReason,
        Instant interruptedAt,
        Phase interruptedPhase,
        Instant createdAt,
        Instant releasedAt,
        Long durationSeconds) {
}
