package es.codeurjc.infracture.identity.api;

public record PublicProfileDTO(
        String username,
        String displayName,
        String bio,
        String avatarUrl) {
}
