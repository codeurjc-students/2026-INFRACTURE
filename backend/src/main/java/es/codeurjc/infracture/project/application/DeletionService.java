package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.identity.application.AccountProjectControl;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.DeletionWorkEvent;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class DeletionService implements AccountProjectControl {

    static final String INCOMPLETE = "Some of its data could not be removed. It is retried automatically.";
    private static final Logger log = LoggerFactory.getLogger(DeletionService.class);

    private final ProjectRepository projectRepository;
    private final ScenarioRepository scenarioRepository;
    private final ProjectService projectService;
    private final ProjectCoverService coverService;
    private final UserService userService;
    private final ScenarioExecutionControl executions;
    private final ObjectStorage storage;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public DeletionService(ProjectRepository projectRepository, ScenarioRepository scenarioRepository,
            ProjectService projectService, ProjectCoverService coverService, UserService userService,
            ScenarioExecutionControl executions, ObjectStorage storage, ApplicationEventPublisher eventPublisher,
            Clock clock, PlatformTransactionManager transactionManager) {
        this.projectRepository = projectRepository;
        this.scenarioRepository = scenarioRepository;
        this.projectService = projectService;
        this.coverService = coverService;
        this.userService = userService;
        this.executions = executions;
        this.storage = storage;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    // Locks users -> projects -> scenarios -> executions, the order Run and deactivation follow.
    public void requestScenarioDeletion(Long ownerId, Long projectId, Long scenarioId) {
        Long newCoverId = transactions.execute(status -> {
            userService.requireActiveLockedUser(ownerId);
            return deleteScenarioForLockedOwner(ownerId, projectId, scenarioId);
        });
        if (newCoverId != null) {
            coverService.refreshCover(projectId, newCoverId);
        }
    }

    // Admin deletion follows the same global lock order (users -> projects -> scenarios -> executions) without
    // requiring the owner account to be active.
    public void requestAdminScenarioDeletion(Long projectId, Long scenarioId) {
        Long newCoverId = transactions.execute(status -> {
            Long ownerId = projectRepository.findOwnerIdById(projectId)
                    .orElseThrow(() -> new NotFoundException("Project not found"));
            userService.lockUser(ownerId);
            return deleteScenarioForLockedOwner(ownerId, projectId, scenarioId);
        });
        if (newCoverId != null) {
            coverService.refreshCover(projectId, newCoverId);
        }
    }

    private Long deleteScenarioForLockedOwner(Long ownerId, Long projectId, Long scenarioId) {
        Project project = projectRepository.findWithLockByIdAndOwnerId(projectId, ownerId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        Scenario scenario = scenarioRepository.findForDeletion(scenarioId, projectId)
                .orElseThrow(() -> new NotFoundException("Scenario not found"));
        scenario.requestDeletion(clock.instant());
        executions.requestStop(Set.of(scenarioId));
        eventPublisher.publishEvent(new DeletionWorkEvent());
        if (!scenarioId.equals(project.getCoverScenarioId())) {
            return null;
        }
        Long oldestId = scenarioRepository
                .findFirstByProjectIdAndDeletionRequestedAtIsNullOrderByCreatedAtAscIdAsc(projectId)
                .map(Scenario::getId).orElse(null);
        scenario.retireCover(project.selectCoverScenario(oldestId));
        return oldestId;
    }

    @Transactional
    public void requestProjectDeletion(Long ownerId, Long projectId) {
        userService.requireActiveLockedUser(ownerId);
        deleteProjectForLockedOwner(ownerId, projectId);
    }

    @Transactional
    public void requestAdminProjectDeletion(Long projectId) {
        Long ownerId = projectRepository.findOwnerIdById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        userService.lockUser(ownerId);
        deleteProjectForLockedOwner(ownerId, projectId);
    }

    private void deleteProjectForLockedOwner(Long ownerId, Long projectId) {
        Project project = projectRepository.findForDeletion(projectId, ownerId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        List<Scenario> scenarios = markProjectForDeletion(project, clock.instant());
        executions.requestStop(scenarios.stream().map(Scenario::getId).toList());
        eventPublisher.publishEvent(new DeletionWorkEvent());
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void requestDeletionForOwner(Long ownerId, Instant requestedAt) {
        for (Project project : projectRepository.findAllForDeletionByOwnerId(ownerId)) {
            markProjectForDeletion(project, requestedAt);
        }
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, OwnerDeletionSummary> pendingDeletionSummaries(Collection<Long> ownerIds) {
        if (ownerIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, OwnerDeletionSummary> summaries = new HashMap<>();
        for (ProjectRepository.OwnerDeletionRow row : projectRepository.findOwnerDeletionSummaries(ownerIds)) {
            summaries.put(row.getOwnerId(), new OwnerDeletionSummary(row.getRemainingProjects(), row.getError()));
        }
        return summaries;
    }

    private List<Scenario> markProjectForDeletion(Project project, Instant now) {
        project.requestDeletion(now);
        List<Scenario> scenarios = scenarioRepository.findAllForDeletion(project.getId());
        scenarios.forEach(scenario -> scenario.requestDeletion(now));
        scenarios.stream().filter(scenario -> scenario.getId().equals(project.getCoverScenarioId())).findFirst()
                .ifPresent(cover -> cover.retireCover(project.selectCoverScenario(null)));
        return scenarios;
    }

    public List<PendingDeletion> getPendingProjects(String ownerEmail) {
        return projectRepository.findPendingDeletions(userService.getUserByEmail(ownerEmail).getId());
    }

    public List<PendingDeletion> getPendingScenarios(String ownerEmail, Long projectId) {
        return scenarioRepository.findPendingDeletions(projectService.getOwnProject(ownerEmail, projectId).getId());
    }

    @Transactional(readOnly = true)
    public List<AdminPendingProjectDeletion> getAdminPendingProjects() {
        return projectRepository.findAdminPendingDeletions();
    }

    @Transactional(readOnly = true)
    public List<PendingDeletion> getAdminPendingScenarios(Long projectId) {
        return scenarioRepository.findPendingDeletions(projectService.getAdminProject(projectId).getId());
    }

    // Returns true while actionable work remains; exhausted cleanups rest until woken.
    public boolean completePending() {
        boolean actionable = false;
        for (Scenario scenario : scenarioRepository.findAllByDeletionRequestedAtIsNotNullOrderById()) {
            if (complete(scenario)) {
                actionable = true;
            }
        }
        projectRepository.deletePendingWithoutScenarios();
        return actionable;
    }

    private boolean complete(Scenario scenario) {
        Long id = scenario.getId();
        String error = null;
        boolean actionable = false;
        try {
            if (executions.isReserved(id)) {
                Optional<String> blocked = executions.blockedCleanup(id);
                error = blocked.orElse(null);
                actionable = blocked.isEmpty();
            } else {
                if (scenario.getRetiredCoverKey() != null) {
                    storage.delete(scenario.getRetiredCoverKey());
                }
                transactions.executeWithoutResult(status -> {
                    executions.deleteHistory(id);
                    scenarioRepository.deleteRow(id);
                });
            }
        } catch (RuntimeException exception) {
            error = INCOMPLETE;
            actionable = true;
            if (!INCOMPLETE.equals(scenario.getDeletionError())) {
                log.warn("The deletion of scenario {} did not finish; it is retried", id, exception);
            }
        }
        if (!Objects.equals(error, scenario.getDeletionError())) {
            scenarioRepository.recordDeletionError(id, error);
        }
        return actionable;
    }
}
