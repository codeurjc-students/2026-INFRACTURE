package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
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
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.ScenarioCloneService.CloneCommand;
import es.codeurjc.infracture.project.application.ScenarioCloneService.ClonedScenario;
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
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

class ScenarioCloneServiceTests {

    private static final ValidatorFactory VALIDATORS = Validation.buildDefaultValidatorFactory();

    private final ProjectRepository projectRepository = mock(ProjectRepository.class);
    private final ScenarioRepository scenarioRepository = mock(ScenarioRepository.class);
    private final UserService userService = mock(UserService.class);
    private final ComponentTemplateService templateService = mock(ComponentTemplateService.class);
    private final ContractCatalog contracts = ContractCatalogs.standard();
    private final PublicGraphProjector publicGraphProjector = new PublicGraphProjector(contracts);
    private final ProjectCoverService coverService = mock(ProjectCoverService.class);
    private final ScenarioCloneService service = new ScenarioCloneService(
            projectRepository,
            scenarioRepository,
            userService,
            templateService,
            publicGraphProjector,
            coverService,
            VALIDATORS.getValidator(),
            mock(PlatformTransactionManager.class));

    private User alice;
    private User bob;
    private User admin;
    private ComponentTemplate httpTemplate;
    private ComponentTemplate redisTemplate;

    @AfterAll
    static void closeValidatorFactory() {
        VALIDATORS.close();
    }

    @BeforeEach
    void setUp() {
        alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        bob = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        admin = new User("admin", "hash", "admin@example.com", "Admin", UserRole.ADMIN);
        ReflectionTestUtils.setField(alice, "id", 1L);
        ReflectionTestUtils.setField(bob, "id", 2L);
        ReflectionTestUtils.setField(admin, "id", 3L);

        httpTemplate = template("http-service", ComponentType.HTTP_SERVICE, "HTTP Service", true);
        redisTemplate = template("redis", ComponentType.REDIS, "Redis", true);

        when(userService.requireActiveLockedUser(1L)).thenReturn(alice);
        when(userService.requireActiveLockedUser(2L)).thenReturn(bob);
        when(userService.requireActiveLockedUser(3L)).thenReturn(admin);

        when(projectRepository.saveAndFlush(any(Project.class))).thenAnswer(invocation -> {
            Project project = invocation.getArgument(0);
            if (project.getId() == null) {
                ReflectionTestUtils.setField(project, "id", 99L);
            }
            return project;
        });
        when(scenarioRepository.saveAndFlush(any(Scenario.class))).thenAnswer(invocation -> {
            Scenario scenario = invocation.getArgument(0);
            if (scenario.getId() == null) {
                ReflectionTestUtils.setField(scenario, "id", 200L);
            }
            return scenario;
        });
    }

    @Test
    void computesDefaultCopyNameWithin30CodePoints() {
        assertThat(ScenarioCloneService.defaultCopyName("Cold cache", true)).isEqualTo("Cold cache (copy)");
        assertThat(ScenarioCloneService.defaultCopyName("Cold cache", false)).isEqualTo("Cold cache");

        String longName = "Very long scenario name 123456";
        String trimmed = ScenarioCloneService.defaultCopyName(longName, true);
        assertThat(trimmed).isEqualTo("Very long scenario name (copy)");
        assertThat(trimmed.codePointCount(0, trimmed.length())).isEqualTo(30);

        // Emoji count as single code points and are never split mid-surrogate.
        String emojiName = "\uD83D\uDE80".repeat(28);
        String emojiCopy = ScenarioCloneService.defaultCopyName(emojiName, true);
        assertThat(emojiCopy).endsWith(" (copy)");
        assertThat(emojiCopy.codePointCount(0, emojiCopy.length())).isEqualTo(30);
    }

    @Test
    void rejectsInvalidDestinationCombinationsBeforeLocking() {
        assertThatThrownBy(() -> service.cloneScenario(1L, 10L, 100L,
                new CloneCommand(10L, "New name", null, "Copy", null)))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.cloneScenario(1L, 10L, 100L,
                new CloneCommand(10L, null, "Desc", "Copy", null)))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.cloneScenario(1L, 10L, 100L,
                new CloneCommand(null, null, null, "Copy", null)))
                .isInstanceOf(InvalidDataException.class);
        verifyNoInteractions(userService, projectRepository, scenarioRepository);
    }

    @Test
    void duplicatesOwnScenarioIntoSameProjectWithNewKeysAndPreservesExistingCover() {
        Project project = project(10L, alice, "Cache lab", ProjectVisibility.PRIVATE);
        UUID apiKey = UUID.randomUUID();
        UUID cacheKey = UUID.randomUUID();
        Scenario source = scenarioWithGraph(100L, project, "Baseline", "Original notes",
                List.of(
                        new ComponentDraft(apiKey, "http-service", "api", 10.0, 20.0,
                                new ComponentConfiguration("CACHE_ASIDE",
                                        Map.of("responseDelayMs", 25, "privateNote", 7))),
                        new ComponentDraft(cacheKey, "redis", "cache", 200.0, 20.0,
                                new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(apiKey, "cache", cacheKey)),
                new Workload(apiKey, "REPEATED_READ", Map.of("requestsPerSecond", 10), 42, 5.0, 15.0));

        when(projectRepository.findWithLockByIdAndOwnerId(10L, 1L)).thenReturn(Optional.of(project));
        when(scenarioRepository.findWithShareLockByIdAndProjectId(100L, 10L)).thenReturn(Optional.of(source));
        when(templateService.getTemplatesByKey(Set.of("http-service", "redis")))
                .thenReturn(Map.of("http-service", httpTemplate, "redis", redisTemplate));
        when(projectRepository.selectCoverScenarioIfMissing(10L, 200L)).thenReturn(0);

        ClonedScenario result = service.cloneScenario(1L, 10L, 100L,
                new CloneCommand(10L, null, null, null, null));

        assertThat(result.projectId()).isEqualTo(10L);
        Scenario copy = result.scenario();
        assertThat(copy.getName()).isEqualTo("Baseline (copy)");
        assertThat(copy.getDescription()).isEqualTo("Original notes");
        assertThat(copy.getComponents()).hasSize(2);
        Component copiedApi = copy.getComponents().stream().filter(c -> c.getName().equals("api")).findFirst()
                .orElseThrow();
        Component copiedCache = copy.getComponents().stream().filter(c -> c.getName().equals("cache")).findFirst()
                .orElseThrow();
        assertThat(copiedApi.getKey()).isNotEqualTo(apiKey);
        assertThat(copiedCache.getKey()).isNotEqualTo(cacheKey);
        // Own duplicate keeps full saved parameters.
        assertThat(copiedApi.getConfiguration().parameters()).containsEntry("privateNote", 7);
        assertThat(copy.getConnections()).containsExactly(new Connection(copiedApi.getKey(), "cache",
                copiedCache.getKey()));
        Workload copiedWorkload = copy.getWorkload().orElseThrow();
        assertThat(copiedWorkload.targetKey()).isEqualTo(copiedApi.getKey());
        assertThat(copiedWorkload.positionX()).isEqualTo(5.0);
        assertThat(copiedWorkload.positionY()).isEqualTo(15.0);
        verify(coverService, never()).refreshCover(any(), any());
    }

    @Test
    void clonesOtherUsersPublicScenarioIntoNewPrivateProjectUsingPublicProjectionAndGeneratesCover() {
        Project sourceProject = project(10L, alice, "Public lab", ProjectVisibility.PUBLIC);
        UUID apiKey = UUID.randomUUID();
        Scenario source = scenarioWithGraph(100L, sourceProject, "Baseline", "Public notes",
                List.of(new ComponentDraft(apiKey, "http-service", "api", 50.0, 60.0,
                        new ComponentConfiguration("STATELESS",
                                Map.of("responseDelayMs", 30, "unrecognizedSecret", 999)))),
                List.of(),
                new Workload(apiKey, "CONSTANT_HTTP",
                        Map.of("requestsPerSecond", 15, "hiddenParam", 123), 7, 1.0, 2.0));

        when(projectRepository.findByIdAndDeletionRequestedAtIsNull(10L)).thenReturn(Optional.of(sourceProject));
        when(scenarioRepository.findWithShareLockByIdAndProjectId(100L, 10L)).thenReturn(Optional.of(source));
        when(templateService.getTemplatesByKey(Set.of("http-service")))
                .thenReturn(Map.of("http-service", httpTemplate));
        when(projectRepository.selectCoverScenarioIfMissing(99L, 200L)).thenReturn(1);

        ClonedScenario result = service.cloneScenario(2L, 10L, 100L,
                new CloneCommand(null, "My fork lab", "Testing it", "Custom scenario", ""));

        assertThat(result.projectId()).isEqualTo(99L);
        Scenario copy = result.scenario();
        assertThat(copy.getProject().getOwner()).isSameAs(bob);
        assertThat(copy.getProject().getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(copy.getProject().getName()).isEqualTo("My fork lab");
        assertThat(copy.getProject().getDescription()).isEqualTo("Testing it");
        assertThat(copy.getName()).isEqualTo("Custom scenario");
        assertThat(copy.getDescription()).isNull();
        // Public projection strips unrecognized parameters from components and workload.
        Component copiedApi = copy.getComponents().getFirst();
        assertThat(copiedApi.getKey()).isNotEqualTo(apiKey);
        assertThat(copiedApi.getConfiguration().parameters()).containsOnly(Map.entry("responseDelayMs", 30));
        Workload copiedWorkload = copy.getWorkload().orElseThrow();
        assertThat(copiedWorkload.targetKey()).isEqualTo(copiedApi.getKey());
        assertThat(copiedWorkload.parameters()).containsOnly(Map.entry("requestsPerSecond", 15));
        verify(coverService).refreshCover(99L, 200L);
    }

    @Test
    void locksActorThenTargetProjectThenSourceScenarioAndReadsSourceProjectWithoutLock() {
        Project sourceProject = project(12L, alice, "Source", ProjectVisibility.PUBLIC);
        Project targetProject = project(30L, bob, "Target", ProjectVisibility.PRIVATE);
        Scenario source = new Scenario(sourceProject, "Empty", null);
        ReflectionTestUtils.setField(source, "id", 100L);

        when(projectRepository.findWithLockByIdAndOwnerId(30L, 2L)).thenReturn(Optional.of(targetProject));
        when(projectRepository.findByIdAndDeletionRequestedAtIsNull(12L)).thenReturn(Optional.of(sourceProject));
        when(scenarioRepository.findWithShareLockByIdAndProjectId(100L, 12L)).thenReturn(Optional.of(source));

        service.cloneScenario(2L, 12L, 100L, new CloneCommand(30L, null, null, null, null));

        InOrder order = inOrder(userService, projectRepository, scenarioRepository);
        order.verify(userService).requireActiveLockedUser(2L);
        order.verify(projectRepository).findWithLockByIdAndOwnerId(30L, 2L);
        order.verify(projectRepository).findByIdAndDeletionRequestedAtIsNull(12L);
        order.verify(scenarioRepository).findWithShareLockByIdAndProjectId(100L, 12L);
        verify(projectRepository, never()).findWithShareLockById(any());
    }

    @Test
    void rejectsOthersPrivateScenarioWithUniformNotFoundEvenForAdmin() {
        Project privateProject = project(10L, alice, "Secret", ProjectVisibility.PRIVATE);
        when(projectRepository.findByIdAndDeletionRequestedAtIsNull(10L)).thenReturn(Optional.of(privateProject));

        assertThatThrownBy(() -> service.cloneScenario(2L, 10L, 100L,
                new CloneCommand(null, "Copy", null, "Copy", null)))
                .isInstanceOf(NotFoundException.class)
                .hasMessage(ScenarioCloneService.NOT_FOUND_MESSAGE);
        assertThatThrownBy(() -> service.cloneScenario(3L, 10L, 100L,
                new CloneCommand(null, "Copy", null, "Copy", null)))
                .isInstanceOf(NotFoundException.class)
                .hasMessage(ScenarioCloneService.NOT_FOUND_MESSAGE);
        verify(scenarioRepository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsPublicScenarioOfInactiveOwnerWithUniformNotFound() {
        alice.deactivate();
        Project publicProject = project(10L, alice, "Old public", ProjectVisibility.PUBLIC);
        when(projectRepository.findByIdAndDeletionRequestedAtIsNull(10L)).thenReturn(Optional.of(publicProject));

        assertThatThrownBy(() -> service.cloneScenario(2L, 10L, 100L,
                new CloneCommand(null, "Copy", null, "Copy", null)))
                .isInstanceOf(NotFoundException.class)
                .hasMessage(ScenarioCloneService.NOT_FOUND_MESSAGE);
        verify(projectRepository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsUnownedTargetProjectWithUniformNotFound() {
        Project sourceProject = project(10L, alice, "Public", ProjectVisibility.PUBLIC);
        when(projectRepository.findByIdAndDeletionRequestedAtIsNull(10L)).thenReturn(Optional.of(sourceProject));
        when(projectRepository.findWithLockByIdAndOwnerId(20L, 2L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.cloneScenario(2L, 10L, 100L,
                new CloneCommand(20L, null, null, "Copy", null)))
                .isInstanceOf(NotFoundException.class)
                .hasMessage(ScenarioCloneService.NOT_FOUND_MESSAGE);
        verify(scenarioRepository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsScenarioWithDisabledComponentTemplateWithoutCreatingProjectOrScenario() {
        Project project = project(10L, alice, "Cache lab", ProjectVisibility.PUBLIC);
        UUID cacheKey = UUID.randomUUID();
        Scenario source = scenarioWithGraph(100L, project, "With Redis", null,
                List.of(new ComponentDraft(cacheKey, "redis", "cache", 10.0, 20.0,
                        new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(), null);
        ComponentTemplate disabledRedis = template("redis", ComponentType.REDIS, "Redis", false);

        when(projectRepository.findByIdAndDeletionRequestedAtIsNull(10L)).thenReturn(Optional.of(project));
        when(scenarioRepository.findWithShareLockByIdAndProjectId(100L, 10L)).thenReturn(Optional.of(source));
        when(templateService.getTemplatesByKey(Set.of("redis"))).thenReturn(Map.of("redis", disabledRedis));

        assertThatThrownBy(() -> service.cloneScenario(2L, 10L, 100L,
                new CloneCommand(null, "New lab", null, "Copy", null)))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("Redis");
        verify(projectRepository, never()).saveAndFlush(any());
        verify(scenarioRepository, never()).saveAndFlush(any());
        verifyNoInteractions(coverService);
    }

    @Test
    void rejectsBlankOrOverlongCustomNames() {
        Project project = project(10L, alice, "Cache lab", ProjectVisibility.PRIVATE);
        Scenario source = new Scenario(project, "Baseline", null);
        ReflectionTestUtils.setField(source, "id", 100L);
        when(projectRepository.findWithLockByIdAndOwnerId(10L, 1L)).thenReturn(Optional.of(project));
        when(scenarioRepository.findWithShareLockByIdAndProjectId(100L, 10L)).thenReturn(Optional.of(source));

        assertThatThrownBy(() -> service.cloneScenario(1L, 10L, 100L,
                new CloneCommand(10L, null, null, "   ", null)))
                .isInstanceOf(ConstraintViolationException.class);
        assertThatThrownBy(() -> service.cloneScenario(1L, 10L, 100L,
                new CloneCommand(10L, null, null, "a".repeat(31), null)))
                .isInstanceOf(ConstraintViolationException.class);
        verify(scenarioRepository, never()).saveAndFlush(any());
    }

    private static Project project(Long id, User owner, String name, ProjectVisibility visibility) {
        Project project = new Project(owner, name, null);
        ReflectionTestUtils.setField(project, "id", id);
        if (visibility == ProjectVisibility.PUBLIC) {
            project.publish(Instant.parse("2026-12-01T10:00:00Z"));
        }
        return project;
    }

    private Scenario scenarioWithGraph(Long id, Project project, String name, String description,
            List<ComponentDraft> components, List<Connection> connections, Workload workload) {
        Scenario scenario = new Scenario(project, name, description);
        ReflectionTestUtils.setField(scenario, "id", id);
        scenario.replaceGraph(1, components, connections, workload,
                Map.of("http-service", httpTemplate, "redis", redisTemplate));
        return scenario;
    }

    private static ComponentTemplate template(String key, ComponentType type, String name, boolean enabled) {
        return new ComponentTemplate(key, name, type, enabled, new ComponentConfiguration("DEFAULT", Map.of()));
    }
}
