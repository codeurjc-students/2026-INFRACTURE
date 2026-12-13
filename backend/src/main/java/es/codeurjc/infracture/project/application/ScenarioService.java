package es.codeurjc.infracture.project.application;

import static es.codeurjc.infracture.project.application.DetailNormalizer.normalizeDescription;
import static es.codeurjc.infracture.project.application.DetailNormalizer.normalizeText;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validator;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ScenarioService {

    private final ScenarioRepository scenarioRepository;
    private final ProjectRepository projectRepository;
    private final ProjectService projectService;
    private final ProjectCoverService coverService;
    private final ComponentTemplateService templateService;
    private final ScenarioValidator scenarioValidator;
    private final PublicGraphProjector publicGraphProjector;
    private final ScenarioExecutionControl executions;
    private final Validator validator;
    private final TransactionTemplate transactions;

    public ScenarioService(
            ScenarioRepository scenarioRepository,
            ProjectRepository projectRepository,
            ProjectService projectService,
            ProjectCoverService coverService,
            ComponentTemplateService templateService,
            ScenarioValidator scenarioValidator,
            PublicGraphProjector publicGraphProjector,
            ScenarioExecutionControl executions,
            Validator validator,
            PlatformTransactionManager transactionManager) {
        this.scenarioRepository = scenarioRepository;
        this.projectRepository = projectRepository;
        this.projectService = projectService;
        this.coverService = coverService;
        this.templateService = templateService;
        this.scenarioValidator = scenarioValidator;
        this.publicGraphProjector = publicGraphProjector;
        this.executions = executions;
        this.validator = validator;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    @Transactional
    public Scenario createScenario(String ownerEmail, Long projectId, String name, String description) {
        // Locked, so no scenario enters a project whose deletion was just requested.
        Project project = projectService.lockOwnProject(ownerEmail, projectId);
        Scenario scenario = new Scenario(project, normalizeText(name), normalizeDescription(description));
        validate(scenario);
        Scenario saved = scenarioRepository.saveAndFlush(scenario);
        projectRepository.selectCoverScenarioIfMissing(project.getId(), saved.getId());
        return saved;
    }

    public Page<Scenario> getScenarios(String ownerEmail, Long projectId, Pageable pageable) {
        Project project = projectService.getOwnProject(ownerEmail, projectId);
        return scenarioRepository.findAllByProjectIdOrderByCreatedAtDescIdDesc(project.getId(), pageable);
    }

    public Scenario getScenario(String ownerEmail, Long projectId, Long id) {
        Project project = projectService.getOwnProject(ownerEmail, projectId);
        return scenarioRepository.findByIdAndProjectId(id, project.getId())
                .orElseThrow(() -> new NotFoundException("Scenario not found"));
    }

    @Transactional
    public Scenario updateScenario(String ownerEmail, Long projectId, Long id, String name, String description) {
        Scenario scenario = lockOwnScenario(ownerEmail, projectId, id);
        requireEditable(scenario);
        scenario.changeDetails(normalizeText(name), normalizeDescription(description));
        validate(scenario);
        return scenarioRepository.saveAndFlush(scenario);
    }

    @Transactional(readOnly = true)
    public ScenarioGraph getGraph(String ownerEmail, Long projectId, Long id) {
        Scenario scenario = getScenario(ownerEmail, projectId, id);
        return new ScenarioGraph(scenario, scenarioValidator.validate(scenario));
    }

    @Transactional(readOnly = true)
    public Page<Scenario> getPublicScenarios(Long projectId, Pageable pageable) {
        Project project = projectService.getPublicProject(projectId);
        return scenarioRepository.findAllByProjectIdOrderByCreatedAtDescIdDesc(project.getId(), pageable);
    }

    @Transactional(readOnly = true)
    public Scenario getPublicScenario(Long projectId, Long id) {
        Project project = projectService.getPublicProject(projectId);
        return scenarioRepository.findByIdAndProjectId(id, project.getId())
                .orElseThrow(() -> new NotFoundException("Scenario not found"));
    }

    @Transactional(readOnly = true)
    public PublicScenarioGraph getPublicGraph(Long projectId, Long id) {
        return publicGraphProjector.project(getPublicScenario(projectId, id));
    }

    @Transactional(readOnly = true)
    public Page<Scenario> getAdminScenarios(Long projectId, Pageable pageable) {
        Project project = projectService.getAdminProject(projectId);
        return scenarioRepository.findAllByProjectIdOrderByCreatedAtDescIdDesc(project.getId(), pageable);
    }

    @Transactional(readOnly = true)
    public Scenario getAdminScenario(Long projectId, Long id) {
        Project project = projectService.getAdminProject(projectId);
        return scenarioRepository.findByIdAndProjectId(id, project.getId())
                .orElseThrow(() -> new NotFoundException("Scenario not found"));
    }

    @Transactional(readOnly = true)
    public PublicScenarioGraph getAdminGraph(Long projectId, Long id) {
        return publicGraphProjector.project(getAdminScenario(projectId, id));
    }

    // Commits the graph save first, then refreshes the automatic cover outside the transaction so S3 I/O
    // never holds a database lock and a cover failure never invalidates the saved graph.
    public ScenarioGraph saveGraph(String ownerEmail, Long projectId, Long id, int expectedRevision,
            List<ComponentDraft> components, List<Connection> connections, Workload workload) {
        ScenarioGraph graph = transactions.execute(status -> {
            Scenario scenario = lockOwnScenario(ownerEmail, projectId, id);
            requireEditable(scenario);
            Set<String> templateKeys = components.stream().map(ComponentDraft::templateKey)
                    .filter(Objects::nonNull).collect(Collectors.toSet());
            List<ComponentDraft> normalized = components.stream()
                    .map(draft -> new ComponentDraft(draft.key(), draft.templateKey(), normalizeText(draft.name()),
                            draft.positionX(), draft.positionY(), draft.configuration()))
                    .toList();
            scenario.replaceGraph(expectedRevision, normalized, connections, workload,
                    templateService.getTemplatesByKey(templateKeys));
            Scenario saved = scenarioRepository.saveAndFlush(scenario);
            return new ScenarioGraph(saved, scenarioValidator.validate(saved));
        });
        coverService.refreshCover(projectId, id);
        return graph;
    }

    // The row lock orders saving and Run on the same scenario: whichever comes second sees the other's result.
    public Scenario lockOwnScenario(String ownerEmail, Long projectId, Long id) {
        Project project = projectService.getOwnProject(ownerEmail, projectId);
        return scenarioRepository.findForUpdateByIdAndProjectId(id, project.getId())
                .orElseThrow(() -> new NotFoundException("Scenario not found"));
    }

    private void requireEditable(Scenario scenario) {
        if (executions.isReserved(scenario.getId())) {
            throw new ConflictException(
                    "The scenario is read-only while an experiment uses it. Stop it to edit the scenario.");
        }
    }

    private void validate(Scenario scenario) {
        Set<ConstraintViolation<Scenario>> violations = validator.validate(scenario);
        if (!violations.isEmpty()) {
            throw new ConstraintViolationException(violations);
        }
    }
}
