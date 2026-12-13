package es.codeurjc.infracture.project.domain;

// A scenario or project whose deletion was accepted and has not finished
public record PendingDeletion(Long id, String name, String error) {
}
