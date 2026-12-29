package es.codeurjc.infracture.identity.application;

public record FollowProfile(String username, String displayName, String avatarKey, boolean following) {
}
