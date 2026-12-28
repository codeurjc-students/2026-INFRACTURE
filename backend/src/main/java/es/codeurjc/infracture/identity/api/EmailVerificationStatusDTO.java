package es.codeurjc.infracture.identity.api;

import java.time.Instant;

public record EmailVerificationStatusDTO(
        boolean emailVerified,
        boolean codePending,
        Instant resendAvailableAt,
        Instant lockedUntil,
        long resendAfterSeconds,
        long lockedForSeconds) {
}
