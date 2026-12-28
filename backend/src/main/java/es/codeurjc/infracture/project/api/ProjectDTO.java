package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.domain.ProjectVisibility;
import java.time.Instant;

public record ProjectDTO(
        Long id,
        String name,
        String description,
        ProjectVisibility visibility,
        Instant publishedAt,
        Long coverScenarioId,
        String coverUrl,
        AuthorDTO author,
        long starCount,
        Instant createdAt,
        Instant updatedAt) {

    public record AuthorDTO(
            String username,
            String displayName) {
    }
}
