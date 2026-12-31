package es.codeurjc.infracture.project.application;

import static es.codeurjc.infracture.project.application.DetailNormalizer.normalizeDescription;
import static es.codeurjc.infracture.project.application.DetailNormalizer.normalizeText;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.PublicProject;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validator;
import java.time.Clock;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProjectService {

    private static final int MAX_PINNED = 3;

    private final ProjectRepository projectRepository;
    private final UserService userService;
    private final Validator validator;
    private final Clock clock;

    public ProjectService(ProjectRepository projectRepository, UserService userService, Validator validator,
            Clock clock) {
        this.projectRepository = projectRepository;
        this.userService = userService;
        this.validator = validator;
        this.clock = clock;
    }

    // Locks the owner row so an in-flight project creation racing with account deletion cannot insert
    // an unmarked project after the deletion has swept the owner's projects.
    @Transactional
    public Project createProject(String ownerEmail, String name, String description) {
        User owner = userService.requireActiveLockedUser(ownerEmail);
        Project project = new Project(owner, normalizeText(name), normalizeDescription(description));
        validate(project);
        return projectRepository.save(project);
    }

    public Page<Project> getOwnProjects(String ownerEmail, Pageable pageable) {
        User owner = userService.getUserByEmail(ownerEmail);
        return projectRepository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(owner.getId(), pageable);
    }

    public Project getOwnProject(String ownerEmail, Long id) {
        User owner = userService.getUserByEmail(ownerEmail);
        return projectRepository.findByIdAndOwnerId(id, owner.getId())
                .orElseThrow(() -> new NotFoundException("Project not found"));
    }

    @Transactional
    public Project updateProject(String ownerEmail, Long id, String name, String description) {
        Project project = lockOwnProject(ownerEmail, id);
        project.changeDetails(normalizeText(name), normalizeDescription(description));
        validate(project);
        project.getOwner().getUsername();
        return projectRepository.saveAndFlush(project);
    }

    @Transactional
    public Project changeVisibility(String ownerEmail, Long id, ProjectVisibility visibility) {
        if (visibility == null) {
            throw new InvalidDataException("Project visibility is required");
        }
        Project project = lockOwnProject(ownerEmail, id);
        switch (visibility) {
            case PUBLIC -> project.publish(clock.instant());
            case PRIVATE -> {
                project.makePrivate();
                projectRepository.unpin(id);
            }
        }
        project.getOwner().getUsername();
        return projectRepository.saveAndFlush(project);
    }

    public List<Project> getPinnedProjects(Long ownerId) {
        return projectRepository.findPinned(ownerId);
    }

    public List<Project> getPublicPinnedProjects(String username) {
        return getPinnedProjects(userService.getActivePublicUser(username).getId());
    }

    // Only public projects are pinned: a place on the profile is there for others to see.
    // Replaces them all, in the given order. The lock on the owner makes two replacements run one at a time.
    @Transactional
    public List<Project> pinProjects(Long ownerId, List<Long> ids) {
        if (ids == null || ids.stream().anyMatch(Objects::isNull) || Set.copyOf(ids).size() != ids.size()) {
            throw new InvalidDataException("Pinned projects must be a list of different projects");
        }
        if (ids.size() > MAX_PINNED) {
            throw new InvalidDataException("At most " + MAX_PINNED + " projects can be pinned");
        }
        userService.requireActiveLockedUser(ownerId);
        if (projectRepository.countOwnPublic(ids, ownerId) != ids.size()) {
            throw new NotFoundException("Public project not found");
        }
        projectRepository.unpinAll(ownerId);
        for (int i = 0; i < ids.size(); i++) {
            projectRepository.pin(ids.get(i), i + 1);
        }
        return projectRepository.findPinned(ownerId);
    }

    Project lockOwnProject(String ownerEmail, Long id) {
        User owner = userService.getUserByEmail(ownerEmail);
        return projectRepository.findWithLockByIdAndOwnerId(id, owner.getId())
                .orElseThrow(() -> new NotFoundException("Project not found"));
    }

    @Transactional(readOnly = true)
    public Page<PublicProject> getPublicProjects(String author, String query, List<ComponentType> blocks,
            PublicProjectSort sort, Long followerId, Pageable pageable) {
        PublicProjectSort effectiveSort = sort == null ? PublicProjectSort.RECENT : sort;
        String normalizedAuthor = author == null ? "" : author.trim().toLowerCase(Locale.ROOT);
        String pattern = toContainsLikePattern(query);
        String neededBlocks = blocks == null ? "" : blocks.stream().map(Enum::name).collect(Collectors.joining(","));
        long effectiveFollowerId = followerId == null ? 0L : followerId;
        Page<PublicProjectRow> found = projectRepository.searchPublicProjects(normalizedAuthor, pattern, neededBlocks,
                effectiveFollowerId, effectiveSort.name(),
                clock.instant().minus(ProjectStarService.TRENDING_WINDOW), pageable);
        Map<Long, Project> projects = projectRepository
                .findPublicProjectsByIds(found.map(PublicProjectRow::getProjectId).getContent()).stream()
                .collect(Collectors.toMap(Project::getId, Function.identity()));
        // One withdrawn or deleted between the two reads is left out.
        List<PublicProject> content = found.stream()
                .filter(row -> projects.containsKey(row.getProjectId()))
                .map(row -> new PublicProject(projects.get(row.getProjectId()), row.getScenarioId(),
                        row.getScenarioName()))
                .toList();
        return new PageImpl<>(content, pageable, found.getTotalElements());
    }

    @Transactional(readOnly = true)
    public Project getPublicProject(Long id) {
        return projectRepository.findPublicProjectById(id)
                .orElseThrow(() -> new NotFoundException("Project not found"));
    }

    @Transactional(readOnly = true)
    public Page<Project> searchAdminProjects(String query, ProjectVisibility visibility, AdminProjectSort sort,
            Pageable pageable) {
        AdminProjectSort effectiveSort = sort == null ? AdminProjectSort.RECENT : sort;
        Pageable sorted = PageRequest.of(pageable.getPageNumber(), pageable.getPageSize(), effectiveSort.toSort());
        String pattern = toContainsLikePattern(query);
        return projectRepository.searchAdminProjects(visibility, pattern, sorted);
    }

    @Transactional(readOnly = true)
    public Project getAdminProject(Long id) {
        return projectRepository.findAdminProjectById(id)
                .orElseThrow(() -> new NotFoundException("Project not found"));
    }

    @Transactional
    public Project unpublishAsAdmin(Long id) {
        Project project = projectRepository.findWithLockByIdAndDeletionRequestedAtIsNull(id)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        project.makePrivate();
        projectRepository.unpin(id);
        project.getOwner().getUsername();
        return projectRepository.saveAndFlush(project);
    }

    static String toContainsLikePattern(String query) {
        String normalized = query == null ? "" : query.trim();
        if (normalized.isEmpty()) {
            return "";
        }
        String escaped = normalized.toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }

    private void validate(Project project) {
        Set<ConstraintViolation<Project>> violations = validator.validate(project);
        if (!violations.isEmpty()) {
            throw new ConstraintViolationException(violations);
        }
    }
}
