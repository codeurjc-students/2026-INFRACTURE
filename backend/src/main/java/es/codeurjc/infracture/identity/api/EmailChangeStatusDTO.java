package es.codeurjc.infracture.identity.api;

import java.time.Instant;

public record EmailChangeStatusDTO(
        String pendingEmail,
        boolean codePending,
        Instant resendAvailableAt,
        Instant lockedUntil,
        long resendAfterSeconds,
        long lockedForSeconds) {
}
