package es.codeurjc.infracture.identity.application;

public record AccountExecutionState(
        Long ownerId,
        String phase,
        String stopCause,
        int cleanupFailures,
        String cleanupError,
        boolean cleanupRetryNeeded) {
}
