package es.codeurjc.infracture.project.application;

import static es.codeurjc.infracture.project.application.DetailNormalizer.normalizeDescription;
import static es.codeurjc.infracture.project.application.DetailNormalizer.normalizeText;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.project.application.PublicScenarioGraph.PublicComponent;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ScenarioCloneService {

    public static final String NOT_FOUND_MESSAGE = "Scenario or destination project not found";
    private static final int MAX_NAME_LENGTH = 30;
    private static final String COPY_SUFFIX = " (copy)";
    private static final int COPY_SUFFIX_LENGTH = COPY_SUFFIX.codePointCount(0, COPY_SUFFIX.length());

    public record CloneCommand(
            Long targetProjectId,
            String newProjectName,
            String newProjectDescription,
            String name,
            String description) {
    }

    public record ClonedScenario(Long projectId, Scenario scenario) {
    }

    private record CloneProjects(Project source, Project target) {
    }

    private record PendingCoverClone(Long projectId, Scenario scenario, boolean assignedCover) {
    }

    private final ProjectRepository projectRepository;
    private final ScenarioRepository scenarioRepository;
    private final UserService userService;
    private final ComponentTemplateService templateService;
    private final PublicGraphProjector publicGraphProjector;
    private final ProjectCoverService coverService;
    private final Validator validator;
    private final TransactionTemplate transactions;

    public ScenarioCloneService(
            ProjectRepository projectRepository,
            ScenarioRepository scenarioRepository,
            UserService userService,
            ComponentTemplateService templateService,
            PublicGraphProjector publicGraphProjector,
            ProjectCoverService coverService,
            Validator validator,
            PlatformTransactionManager transactionManager) {
        this.projectRepository = projectRepository;
        this.scenarioRepository = scenarioRepository;
        this.userService = userService;
        this.templateService = templateService;
        this.publicGraphProjector = publicGraphProjector;
        this.coverService = coverService;
        this.validator = validator;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public static String defaultCopyName(String originalName, boolean sameProject) {
        String base = Objects.requireNonNullElse(normalizeText(originalName), "");
        if (!sameProject) {
            return truncateCodePoints(base, MAX_NAME_LENGTH);
        }
        if (base.codePointCount(0, base.length()) + COPY_SUFFIX_LENGTH <= MAX_NAME_LENGTH) {
            return base + COPY_SUFFIX;
        }
        return truncateCodePoints(base, MAX_NAME_LENGTH - COPY_SUFFIX_LENGTH).stripTrailing() + COPY_SUFFIX;
    }

    public ClonedScenario cloneScenario(
            Long actorId, Long sourceProjectId, Long sourceScenarioId, CloneCommand command) {
        validateCommand(command);
        PendingCoverClone result = Objects.requireNonNull(transactions.execute(status -> {
            User actor = userService.requireActiveLockedUser(actorId);
            CloneProjects projects = lockProjects(actor.getId(), sourceProjectId, command.targetProjectId());
            Project sourceProject = projects.source();
            boolean isOwn = sourceProject.getOwner().getId().equals(actor.getId());

            if (!isOwn && (sourceProject.getVisibility() != ProjectVisibility.PUBLIC
                    || !sourceProject.getOwner().isActive())) {
                throw notFound();
            }

            Scenario sourceScenario = scenarioRepository
                    .findWithShareLockByIdAndProjectId(sourceScenarioId, sourceProjectId)
                    .orElseThrow(ScenarioCloneService::notFound);

            Map<String, ComponentTemplate> templates = requireEnabledTemplates(sourceScenario);

            Project targetProject = projects.target();
            if (targetProject == null) {
                targetProject = new Project(actor, normalizeText(command.newProjectName()),
                        normalizeDescription(command.newProjectDescription()));
                validate(targetProject);
                targetProject = projectRepository.saveAndFlush(targetProject);
            }

            boolean sameProject = targetProject.getId().equals(sourceProject.getId());
            String scenarioName = command.name() == null
                    ? defaultCopyName(sourceScenario.getName(), sameProject)
                    : normalizeText(command.name());
            String scenarioDescription = command.description() == null
                    ? sourceScenario.getDescription()
                    : normalizeDescription(command.description());

            Scenario copy = new Scenario(targetProject, scenarioName, scenarioDescription);
            validate(copy);
            copyGraph(sourceScenario, copy, isOwn, templates);

            Scenario saved = scenarioRepository.saveAndFlush(copy);
            boolean assignedCover =
                    projectRepository.selectCoverScenarioIfMissing(targetProject.getId(), saved.getId()) > 0;
            return new PendingCoverClone(targetProject.getId(), saved, assignedCover);
        }));

        if (result.assignedCover()) {
            coverService.refreshCover(result.projectId(), result.scenario().getId());
        }
        return new ClonedScenario(result.projectId(), result.scenario());
    }

    private void validateCommand(CloneCommand command) {
        if (command == null) {
            throw new InvalidDataException("Clone destination is required");
        }
        if (command.targetProjectId() != null) {
            if (command.newProjectName() != null || command.newProjectDescription() != null) {
                throw new InvalidDataException("Cannot combine targetProjectId with new project details");
            }
        } else if (command.newProjectName() == null) {
            throw new InvalidDataException("Choose an existing project or provide a new project name");
        }
    }

    private CloneProjects lockProjects(Long actorId, Long sourceProjectId, Long targetProjectId) {
        Project target = targetProjectId == null
                ? null
                : projectRepository.findWithLockByIdAndOwnerId(targetProjectId, actorId)
                        .orElseThrow(ScenarioCloneService::notFound);
        Project source = sourceProjectId.equals(targetProjectId)
                ? target
                : projectRepository.findByIdAndDeletionRequestedAtIsNull(sourceProjectId)
                        .orElseThrow(ScenarioCloneService::notFound);
        return new CloneProjects(source, target);
    }

    private Map<String, ComponentTemplate> requireEnabledTemplates(Scenario sourceScenario) {
        Set<String> templateKeys = sourceScenario.getComponents().stream()
                .map(Component::getTemplateKey)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        if (templateKeys.isEmpty()) {
            return Map.of();
        }
        Map<String, ComponentTemplate> templates = templateService.getTemplatesByKey(templateKeys);
        List<String> disabled = templateKeys.stream()
                .filter(key -> {
                    ComponentTemplate template = templates.get(key);
                    return template == null || !template.isEnabled();
                })
                .map(key -> {
                    ComponentTemplate template = templates.get(key);
                    return template == null ? key : template.getName();
                })
                .distinct()
                .sorted()
                .toList();
        if (!disabled.isEmpty()) {
            String message = disabled.size() == 1
                    ? "Cannot copy this scenario because component template %s is disabled"
                            .formatted(disabled.getFirst())
                    : "Cannot copy this scenario because component templates %s are disabled"
                            .formatted(String.join(", ", disabled));
            throw new ConflictException(message);
        }
        return templates;
    }

    private void copyGraph(
            Scenario sourceScenario, Scenario targetScenario, boolean isOwn, Map<String, ComponentTemplate> templates) {
        List<ComponentDraft> sourceDrafts;
        List<Connection> sourceConnections;
        Workload sourceWorkload;
        if (isOwn) {
            sourceDrafts = sourceScenario.getComponents().stream().map(ScenarioCloneService::toDraft).toList();
            sourceConnections = sourceScenario.getConnections();
            sourceWorkload = sourceScenario.getWorkload().orElse(null);
        } else {
            PublicScenarioGraph projected = publicGraphProjector.project(sourceScenario);
            sourceDrafts = projected.components().stream().map(ScenarioCloneService::toDraft).toList();
            sourceConnections = projected.connections();
            sourceWorkload = projected.workload();
        }

        Map<UUID, UUID> keyMap = new HashMap<>();
        List<ComponentDraft> drafts = sourceDrafts.stream()
                .map(draft -> {
                    UUID freshKey = UUID.randomUUID();
                    keyMap.put(draft.key(), freshKey);
                    return new ComponentDraft(freshKey, draft.templateKey(), draft.name(),
                            draft.positionX(), draft.positionY(), draft.configuration());
                })
                .toList();

        List<Connection> connections = sourceConnections.stream()
                .map(connection -> new Connection(
                        keyMap.get(connection.sourceKey()),
                        connection.port(),
                        keyMap.get(connection.targetKey())))
                .toList();
        Workload workload = copyWorkload(sourceWorkload, keyMap);

        if (!drafts.isEmpty() || !connections.isEmpty() || workload != null) {
            targetScenario.replaceGraph(targetScenario.getRevision(), drafts, connections, workload, templates);
        }
    }

    private static Workload copyWorkload(Workload sourceWorkload, Map<UUID, UUID> keyMap) {
        if (sourceWorkload == null) {
            return null;
        }
        UUID mappedTarget = sourceWorkload.targetKey() == null ? null : keyMap.get(sourceWorkload.targetKey());
        return new Workload(
                mappedTarget,
                sourceWorkload.profile(),
                Map.copyOf(sourceWorkload.parameters()),
                sourceWorkload.seed(),
                sourceWorkload.positionX(),
                sourceWorkload.positionY());
    }

    private static ComponentDraft toDraft(Component component) {
        return new ComponentDraft(
                component.getKey(),
                component.getTemplateKey(),
                component.getName(),
                component.getPositionX(),
                component.getPositionY(),
                new ComponentConfiguration(
                        component.getConfiguration().profile(),
                        Map.copyOf(component.getConfiguration().parameters())));
    }

    private static ComponentDraft toDraft(PublicComponent component) {
        return new ComponentDraft(
                component.key(),
                component.templateKey(),
                component.name(),
                component.positionX(),
                component.positionY(),
                new ComponentConfiguration(component.profile(), Map.copyOf(component.parameters())));
    }

    private <T> void validate(T entity) {
        Set<ConstraintViolation<T>> violations = validator.validate(entity);
        if (!violations.isEmpty()) {
            throw new ConstraintViolationException(violations);
        }
    }

    private static NotFoundException notFound() {
        return new NotFoundException(NOT_FOUND_MESSAGE);
    }

    private static String truncateCodePoints(String value, int maxCodePoints) {
        String safe = Objects.requireNonNullElse(value, "");
        if (safe.codePointCount(0, safe.length()) <= maxCodePoints) {
            return safe;
        }
        int endIndex = safe.offsetByCodePoints(0, maxCodePoints);
        return safe.substring(0, endIndex);
    }
}
