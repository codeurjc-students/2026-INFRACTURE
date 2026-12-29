package es.codeurjc.infracture.identity.api;

import java.time.Instant;

public record PublicProfileDTO(
        String username,
        String displayName,
        String bio,
        String avatarUrl,
        Instant createdAt,
        long followersCount,
        long followingCount,
        boolean followListsPublic) {
}
