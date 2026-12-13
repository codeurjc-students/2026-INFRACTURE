package es.codeurjc.infracture.project.api;

// A project deletion accepted by the server and not finished yet, shown in administration with its owner.
public record AdminPendingProjectDeletionDTO(Long id, String name, String ownerUsername, String error) {
}
