package es.codeurjc.infracture.identity.api;

import java.time.Instant;

public record PendingAccountDeletionDTO(
        Long id,
        String username,
        String displayName,
        Instant requestedAt,
        long remainingProjects,
        String error,
        AdminActiveExecutionDTO activeExecution) {
}
