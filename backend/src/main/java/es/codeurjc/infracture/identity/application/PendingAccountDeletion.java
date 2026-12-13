package es.codeurjc.infracture.identity.application;

import java.time.Instant;

// An account whose administrative deletion was accepted and has not finished yet.
public record PendingAccountDeletion(
        Long id,
        String username,
        String displayName,
        Instant requestedAt,
        long remainingProjects,
        String error,
        AccountExecutionState activeExecution) {
}
