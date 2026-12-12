package es.codeurjc.infracture.identity.api;

public record AdminActiveExecutionDTO(
        String phase,
        String stopCause,
        int cleanupFailures,
        String cleanupError,
        boolean cleanupRetryNeeded) {
}
