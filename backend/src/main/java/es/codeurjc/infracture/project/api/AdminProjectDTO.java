package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.domain.ProjectVisibility;
import java.time.Instant;

public record AdminProjectDTO(
        Long id,
        String name,
        String description,
        ProjectVisibility visibility,
        Instant publishedAt,
        Long coverScenarioId,
        String coverUrl,
        OwnerDTO owner,
        Instant createdAt,
        Instant updatedAt) {

    public record OwnerDTO(
            Long id,
            String username,
            String displayName,
            boolean active) {
    }
}
