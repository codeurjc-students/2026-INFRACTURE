package es.codeurjc.infracture.project.api;

// A deletion that leaves the list has finished.
public record PendingDeletionDTO(Long id, String name, String error) {
}
