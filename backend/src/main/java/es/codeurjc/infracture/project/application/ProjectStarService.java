package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.PublicProject;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository.ProjectStarCountRow;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProjectStarService {

    private final ProjectRepository projectRepository;
    private final UserService userService;
    private final Clock clock;

    public ProjectStarService(ProjectRepository projectRepository, UserService userService, Clock clock) {
        this.projectRepository = projectRepository;
        this.userService = userService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ProjectStarState getStar(Long userId, Long projectId) {
        Project project = projectRepository.findPublicProjectById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        boolean starred = !project.getOwner().getId().equals(userId)
                && projectRepository.hasStar(userId, projectId);
        return new ProjectStarState(projectRepository.countActiveStars(projectId), starred);
    }

    // Locks users(actor) -> projects(target, FOR SHARE) to follow the global lock order and prevent inserting
    // a star on a project being unpublished or deleted concurrently.
    @Transactional
    public ProjectStarState star(Long userId, Long projectId) {
        userService.requireActiveLockedUser(userId);
        Project project = projectRepository.findWithShareLockById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        if (project.getVisibility() != ProjectVisibility.PUBLIC || !project.getOwner().isActive()) {
            throw new NotFoundException("Project not found");
        }
        if (project.getOwner().getId().equals(userId)) {
            throw new ConflictException("You cannot star your own project");
        }
        projectRepository.insertStarIfAbsent(userId, projectId, clock.instant());
        return new ProjectStarState(projectRepository.countActiveStars(projectId), true);
    }

    @Transactional
    public ProjectStarState unstar(Long userId, Long projectId) {
        projectRepository.findPublicProjectById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        projectRepository.deleteStar(userId, projectId);
        return new ProjectStarState(projectRepository.countActiveStars(projectId), false);
    }

    @Transactional(readOnly = true)
    public Page<PublicProject> getStarredProjects(Long userId, String query, StarredProjectSort sort,
            Pageable pageable) {
        StarredProjectSort effectiveSort = sort == null ? StarredProjectSort.STARRED : sort;
        String pattern = ProjectService.toContainsLikePattern(query);
        Page<PublicProjectRow> found = projectRepository.searchStarredProjects(userId, pattern, "",
                effectiveSort.name(), pageable);
        List<Long> ids = found.map(PublicProjectRow::getProjectId).getContent();
        Map<Long, Project> projects = ids.isEmpty()
                ? Map.of()
                : projectRepository.findPublicProjectsByIds(ids).stream()
                        .collect(Collectors.toMap(Project::getId, Function.identity()));
        List<PublicProject> content = found.stream()
                .filter(row -> projects.containsKey(row.getProjectId()))
                .map(row -> new PublicProject(projects.get(row.getProjectId()), row.getScenarioId(),
                        row.getScenarioName()))
                .toList();
        return new PageImpl<>(content, pageable, found.getTotalElements());
    }

    // Private projects hide their stars until republished.
    @Transactional(readOnly = true)
    public long starCount(Project project) {
        if (project == null || project.getId() == null || project.getVisibility() != ProjectVisibility.PUBLIC) {
            return 0L;
        }
        return projectRepository.countActiveStars(project.getId());
    }

    @Transactional(readOnly = true)
    public Map<Long, Long> starCounts(Collection<Project> projects) {
        List<Long> publicIds = projects.stream()
                .filter(Objects::nonNull)
                .filter(project -> project.getId() != null && project.getVisibility() == ProjectVisibility.PUBLIC)
                .map(Project::getId)
                .distinct()
                .toList();
        if (publicIds.isEmpty()) {
            return Map.of();
        }
        return projectRepository.countActiveStarsByProjectIds(publicIds).stream()
                .collect(Collectors.toMap(ProjectStarCountRow::getProjectId, ProjectStarCountRow::getStarCount));
    }
}
