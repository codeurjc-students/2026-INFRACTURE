package es.codeurjc.infracture.identity.api;

public record FollowProfileDTO(
        String username,
        String displayName,
        String avatarUrl,
        boolean following) {
}
