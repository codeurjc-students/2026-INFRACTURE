package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectStarState;
import es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectStarHistory;
import es.codeurjc.infracture.project.domain.PublicProject;
import org.mapstruct.Mapper;
import org.mapstruct.MappingConstants;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface ProjectMapper {

    default ProjectDTO toDTO(Project project, long starCount) {
        return toDTO(project, "/api/v1/projects/" + project.getId() + "/cover", starCount);
    }

    default ProjectDTO toPublicDTO(Project project, long starCount) {
        return toDTO(project, "/api/v1/public/projects/" + project.getId() + "/cover", starCount);
    }

    default PublicProjectDTO toPublicDTO(PublicProject found, long starCount, long recentStarCount) {
        return new PublicProjectDTO(toPublicDTO(found.project(), starCount), found.scenarioId() == null
                ? null
                : new PublicProjectDTO.ShownScenarioDTO(found.scenarioId(), found.scenarioName()),
                recentStarCount);
    }

    ProjectStarDTO toDTO(ProjectStarState state);

    StarHistoryDTO toDTO(ProjectStarHistory history);

    default AdminProjectDTO toAdminDTO(Project project) {
        String coverUrl = project.getCoverImageKey() == null
                ? null
                : "/api/v1/admin/projects/" + project.getId() + "/cover?v="
                        + ProjectCoverService.version(project.getCoverImageKey());
        return new AdminProjectDTO(
                project.getId(),
                project.getName(),
                project.getDescription(),
                project.getVisibility(),
                project.getPublishedAt(),
                project.getCoverScenarioId(),
                coverUrl,
                toOwnerDTO(project.getOwner()),
                project.getCreatedAt(),
                project.getUpdatedAt());
    }

    ProjectDTO.AuthorDTO toAuthorDTO(User owner);

    AdminProjectDTO.OwnerDTO toOwnerDTO(User owner);

    PendingDeletionDTO toDTO(PendingDeletion deletion);

    AdminPendingProjectDeletionDTO toDTO(AdminPendingProjectDeletion deletion);

    private ProjectDTO toDTO(Project project, String coverBasePath, long starCount) {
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
                starCount,
                project.getCreatedAt(),
                project.getUpdatedAt());
    }
}
