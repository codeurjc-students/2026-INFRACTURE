package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.ValidationIssue;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

class ScenarioServiceTests {

    private static final ValidatorFactory VALIDATORS = Validation.buildDefaultValidatorFactory();
    private static final String OWNER_EMAIL = "alice@example.com";

    private final ScenarioRepository repository = mock(ScenarioRepository.class);
    private final ProjectRepository projectRepository = mock(ProjectRepository.class);
    private final ProjectService projectService = mock(ProjectService.class);
    private final ProjectCoverService coverService = mock(ProjectCoverService.class);
    private final ComponentTemplateService templateService = mock(ComponentTemplateService.class);
    private final ContractCatalog contracts = ContractCatalogs.standard();
    private final ScenarioExecutionControl executions = mock(ScenarioExecutionControl.class);
    private final ScenarioService service = new ScenarioService(repository, projectRepository, projectService,
            coverService, templateService, new ScenarioValidator(contracts), new PublicGraphProjector(contracts),
            executions, VALIDATORS.getValidator(), mock(PlatformTransactionManager.class));
    private final Project project = new Project(new User("alice", "hash", OWNER_EMAIL, "Alice", UserRole.USER),
            "Cache lab", null);

    @AfterAll
    static void closeValidatorFactory() {
        VALIDATORS.close();
    }

    @BeforeEach
    void identifyOwnProject() {
        ReflectionTestUtils.setField(project, "id", 5L);
        when(projectService.getOwnProject(OWNER_EMAIL, 5L)).thenReturn(project);
        when(projectService.lockOwnProject(OWNER_EMAIL, 5L)).thenReturn(project);
        when(repository.save(any(Scenario.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(repository.saveAndFlush(any(Scenario.class))).thenAnswer(invocation -> {
            Scenario scenario = invocation.getArgument(0);
            if (scenario.getId() == null) {
                ReflectionTestUtils.setField(scenario, "id", 10L);
            }
            return scenario;
        });
    }

    @Test
    void createsEmptyScenarioInOwnProjectAtInitialRevision() {
        Scenario created = service.createScenario(OWNER_EMAIL, 5L, "  Cold cache  ", "   ");

        assertThat(created.getProject()).isSameAs(project);
        assertThat(created.getName()).isEqualTo("Cold cache");
        assertThat(created.getDescription()).isNull();
        assertThat(created.getRevision()).isEqualTo(1);
        verify(repository).saveAndFlush(created);
        verify(projectRepository).selectCoverScenarioIfMissing(5L, created.getId());
    }

    @Test
    void rejectsScenarioInProjectOfAnotherAccount() {
        when(projectService.getOwnProject(OWNER_EMAIL, 9L)).thenThrow(new NotFoundException("Project not found"));
        when(projectService.lockOwnProject(OWNER_EMAIL, 9L)).thenThrow(new NotFoundException("Project not found"));

        assertThatThrownBy(() -> service.createScenario(OWNER_EMAIL, 9L, "Cold cache", null))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Project not found");
        assertThatThrownBy(() -> service.getScenarios(OWNER_EMAIL, 9L, PageRequest.of(0, 10)))
                .isInstanceOf(NotFoundException.class);
        verifyNoInteractions(repository);
    }

    @Test
    void rejectsInvalidDetailsWithoutSaving() {
        assertThatThrownBy(() -> service.createScenario(OWNER_EMAIL, 5L, " ", null))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining("Scenario name is required");
        assertThatThrownBy(() -> service.createScenario(OWNER_EMAIL, 5L, "n".repeat(31), null))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining("at most 30 characters");
        assertThatThrownBy(() -> service.createScenario(OWNER_EMAIL, 5L, "Lab", "d".repeat(281)))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining("at most 280 characters");
        verify(repository, never()).save(any());
    }

    @Test
    void listsScenariosOfOwnProject() {
        PageRequest pageable = PageRequest.of(1, 10);
        Page<Scenario> page = new PageImpl<>(List.of(new Scenario(project, "Cold cache", null)), pageable, 11);
        when(repository.findAllByProjectIdOrderByCreatedAtDescIdDesc(5L, pageable)).thenReturn(page);

        assertThat(service.getScenarios(OWNER_EMAIL, 5L, pageable)).isSameAs(page);
    }

    @Test
    void treatsScenariosOutsideTheProjectAsNotFound() {
        when(repository.findByIdAndProjectId(99L, 5L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getScenario(OWNER_EMAIL, 5L, 99L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
        assertThatThrownBy(() -> service.updateScenario(OWNER_EMAIL, 5L, 99L, "Taken over", null))
                .isInstanceOf(NotFoundException.class);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void renamesScenarioKeepingProjectAndRevision() {
        Scenario existing = new Scenario(project, "Old name", "Old description");
        when(repository.findForUpdateByIdAndProjectId(3L, 5L)).thenReturn(Optional.of(existing));

        Scenario updated = service.updateScenario(OWNER_EMAIL, 5L, 3L, " New name ", "");

        assertThat(updated.getName()).isEqualTo("New name");
        assertThat(updated.getDescription()).isNull();
        assertThat(updated.getProject()).isSameAs(project);
        assertThat(updated.getRevision()).isEqualTo(1);
        verify(repository).saveAndFlush(existing);
    }

    @Test
    void rejectsInvalidRenameWithoutSaving() {
        when(repository.findForUpdateByIdAndProjectId(3L, 5L))
                .thenReturn(Optional.of(new Scenario(project, "Lab", null)));

        assertThatThrownBy(() -> service.updateScenario(OWNER_EMAIL, 5L, 3L, "", null))
                .isInstanceOf(ConstraintViolationException.class);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void savesTheGraphOfOwnScenarioUnderLockWithNormalizedNames() {
        Scenario existing = new Scenario(project, "Lab", null);
        UUID key = UUID.randomUUID();
        when(repository.findForUpdateByIdAndProjectId(3L, 5L)).thenReturn(Optional.of(existing));
        when(templateService.getTemplatesByKey(Set.of("redis"))).thenReturn(
                Map.of("redis", new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                        new ComponentConfiguration("DEFAULT", Map.of()))));

        ScenarioGraph saved = service.saveGraph(OWNER_EMAIL, 5L, 3L, 1, List.of(new ComponentDraft(
                key, "redis", "  cache  ", 10, 20, new ComponentConfiguration("CACHE_ASIDE", Map.of()))), List.of(),
                null);

        assertThat(saved.scenario().getRevision()).isEqualTo(2);
        assertThat(saved.scenario().getComponents()).singleElement()
                .satisfies(component -> assertThat(component.getName()).isEqualTo("cache"));
        assertThat(saved.issues()).extracting(ValidationIssue::code).containsExactly("UNKNOWN_PROFILE", "NO_WORKLOAD");
        verify(repository).saveAndFlush(existing);
        verify(repository, never()).findByIdAndProjectId(any(), any());
        verify(coverService).refreshCover(5L, 3L);
    }

    @Test
    void rejectsTheGraphOfAScenarioOutsideTheProject() {
        assertThatThrownBy(() -> service.saveGraph(OWNER_EMAIL, 5L, 99L, 1, List.of(), List.of(), null))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
        verifyNoInteractions(templateService);
        verifyNoInteractions(coverService);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void keepsAReservedScenarioReadOnly() {
        Scenario reserved = new Scenario(project, "Lab", null);
        ReflectionTestUtils.setField(reserved, "id", 3L);
        when(repository.findForUpdateByIdAndProjectId(3L, 5L)).thenReturn(Optional.of(reserved));
        when(executions.isReserved(3L)).thenReturn(true);

        assertThatThrownBy(() -> service.saveGraph(OWNER_EMAIL, 5L, 3L, 1, List.of(), List.of(), null))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The scenario is read-only while an experiment uses it. Stop it to edit the scenario.");
        assertThatThrownBy(() -> service.updateScenario(OWNER_EMAIL, 5L, 3L, "Renamed", null))
                .isInstanceOf(ConflictException.class);
        assertThat(reserved.getRevision()).isEqualTo(1);
        assertThat(reserved.getName()).isEqualTo("Lab");
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void listsAndLoadsPublicScenariosAndProjectsPublicGraph() {
        PageRequest pageable = PageRequest.of(0, 10);
        Scenario scenario = new Scenario(project, "Cold cache", "Shared design");
        UUID apiKey = UUID.randomUUID();
        scenario.replaceGraph(
                1,
                List.of(new ComponentDraft(
                        apiKey,
                        "http-service",
                        "api",
                        10,
                        20,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 15, "password", 99)))),
                List.of(),
                null,
                Map.of("http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))));
        Page<Scenario> page = new PageImpl<>(List.of(scenario), pageable, 1);

        when(projectService.getPublicProject(5L)).thenReturn(project);
        when(repository.findAllByProjectIdOrderByCreatedAtDescIdDesc(5L, pageable)).thenReturn(page);
        when(repository.findByIdAndProjectId(3L, 5L)).thenReturn(Optional.of(scenario));

        assertThat(service.getPublicScenarios(5L, pageable)).isSameAs(page);
        assertThat(service.getPublicScenario(5L, 3L)).isSameAs(scenario);

        PublicScenarioGraph graph = service.getPublicGraph(5L, 3L);
        assertThat(graph.revision()).isEqualTo(2);
        assertThat(graph.components()).singleElement().satisfies(component -> {
            assertThat(component.key()).isEqualTo(apiKey);
            assertThat(component.parameters()).containsExactly(Map.entry("responseDelayMs", 15));
        });
    }

    @Test
    void rejectsPublicScenarioAccessWhenProjectIsHiddenOrScenarioMissing() {
        when(projectService.getPublicProject(9L)).thenThrow(new NotFoundException("Project not found"));
        when(projectService.getPublicProject(5L)).thenReturn(project);
        when(repository.findByIdAndProjectId(99L, 5L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getPublicScenarios(9L, PageRequest.of(0, 10)))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Project not found");
        assertThatThrownBy(() -> service.getPublicScenario(9L, 1L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Project not found");
        assertThatThrownBy(() -> service.getPublicGraph(9L, 1L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Project not found");
        assertThatThrownBy(() -> service.getPublicScenario(5L, 99L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
        assertThatThrownBy(() -> service.getPublicGraph(5L, 99L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
    }

    @Test
    void listsAndLoadsAdminScenariosAndProjectsReadOnlyGraph() {
        PageRequest pageable = PageRequest.of(0, 10);
        Scenario scenario = new Scenario(project, "Private scenario", "Internal draft");
        UUID apiKey = UUID.randomUUID();
        scenario.replaceGraph(
                1,
                List.of(new ComponentDraft(
                        apiKey,
                        "http-service",
                        "api",
                        15,
                        25,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 10, "secret", 42)))),
                List.of(),
                null,
                Map.of("http-service", new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))));
        Page<Scenario> page = new PageImpl<>(List.of(scenario), pageable, 1);

        when(projectService.getAdminProject(5L)).thenReturn(project);
        when(repository.findAllByProjectIdOrderByCreatedAtDescIdDesc(5L, pageable)).thenReturn(page);
        when(repository.findByIdAndProjectId(3L, 5L)).thenReturn(Optional.of(scenario));

        assertThat(service.getAdminScenarios(5L, pageable)).isSameAs(page);
        assertThat(service.getAdminScenario(5L, 3L)).isSameAs(scenario);

        PublicScenarioGraph graph = service.getAdminGraph(5L, 3L);
        assertThat(graph.revision()).isEqualTo(2);
        assertThat(graph.components()).singleElement().satisfies(component -> {
            assertThat(component.key()).isEqualTo(apiKey);
            assertThat(component.parameters()).containsExactly(Map.entry("responseDelayMs", 10));
        });
    }

    @Test
    void rejectsAdminScenarioAccessWhenProjectOrScenarioIsMissing() {
        when(projectService.getAdminProject(9L)).thenThrow(new NotFoundException("Project not found"));
        when(projectService.getAdminProject(5L)).thenReturn(project);
        when(repository.findByIdAndProjectId(99L, 5L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getAdminScenarios(9L, PageRequest.of(0, 10)))
                .isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.getAdminScenario(5L, 99L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
        assertThatThrownBy(() -> service.getAdminGraph(5L, 99L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
    }
}
