package es.codeurjc.infracture.project.domain;

// A project whose deletion was accepted and has not finished, shown in administration with its owner.
public record AdminPendingProjectDeletion(Long id, String name, String ownerUsername, String error) {
}
