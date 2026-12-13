package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import org.mapstruct.Mapper;
import org.mapstruct.MappingConstants;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface ProjectMapper {

    default ProjectDTO toDTO(Project project) {
        return toDTO(project, "/api/v1/projects/" + project.getId() + "/cover");
    }

    default ProjectDTO toPublicDTO(Project project) {
        return toDTO(project, "/api/v1/public/projects/" + project.getId() + "/cover");
    }

    ProjectDTO.AuthorDTO toAuthorDTO(User owner);

    PendingDeletionDTO toDTO(PendingDeletion deletion);

    private ProjectDTO toDTO(Project project, String coverBasePath) {
        String coverUrl = project.getCoverImageKey() == null
                ? null
                : coverBasePath + "?v=" + ProjectCoverService.version(project.getCoverImageKey());
        return new ProjectDTO(
                project.getId(),
                project.getName(),
                project.getDescription(),
                project.getVisibility(),
                project.getPublishedAt(),
                project.getCoverScenarioId(),
                coverUrl,
                toAuthorDTO(project.getOwner()),
                project.getCreatedAt(),
                project.getUpdatedAt());
    }
}
