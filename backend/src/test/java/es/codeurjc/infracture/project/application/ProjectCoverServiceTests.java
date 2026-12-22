package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.ObjectStorage.StoredObject;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

class ProjectCoverServiceTests {

    private static final String OWNER_EMAIL = "alice@example.com";
    private static final Long PROJECT_ID = 42L;
    private static final Long FIRST_SCENARIO_ID = 101L;
    private static final Long SECOND_SCENARIO_ID = 102L;
    private static final String OLD_KEY = "covers/42/11111111-1111-1111-1111-111111111111.svg";

    private final ProjectRepository projectRepository = mock(ProjectRepository.class);
    private final ScenarioRepository scenarioRepository = mock(ScenarioRepository.class);
    private final ProjectService projectService = mock(ProjectService.class);
    private final ObjectStorage storage = mock(ObjectStorage.class);
    private final ProjectCoverRenderer renderer = mock(ProjectCoverRenderer.class);
    private final ProjectCoverService service = new ProjectCoverService(
            projectRepository,
            scenarioRepository,
            projectService,
            storage,
            renderer,
            mock(PlatformTransactionManager.class));

    private final User owner = new User("alice", "hash", OWNER_EMAIL, "Alice", UserRole.USER);
    private final Project project = new Project(owner, "Cache lab", null);
    private final Scenario firstScenario = new Scenario(project, "Cold cache", null);
    private final Scenario secondScenario = new Scenario(project, "Warm cache", null);

    @BeforeEach
    void setUp() {
        owner.setId(7L);
        ReflectionTestUtils.setField(project, "id", PROJECT_ID);
        ReflectionTestUtils.setField(firstScenario, "id", FIRST_SCENARIO_ID);
        ReflectionTestUtils.setField(secondScenario, "id", SECOND_SCENARIO_ID);
        project.selectCoverScenario(FIRST_SCENARIO_ID);
        project.replaceCoverImageKey(OLD_KEY);
        addHttpComponent(firstScenario);
        addHttpComponent(secondScenario);

        when(projectService.lockOwnProject(OWNER_EMAIL, PROJECT_ID)).thenReturn(project);
        when(projectService.getOwnProject(OWNER_EMAIL, PROJECT_ID)).thenReturn(project);
        when(projectRepository.findById(PROJECT_ID)).thenReturn(Optional.of(project));
        when(projectRepository.findWithLockById(PROJECT_ID)).thenReturn(Optional.of(project));
        when(projectRepository.saveAndFlush(project)).thenReturn(project);
        when(scenarioRepository.findByIdAndProjectId(FIRST_SCENARIO_ID, PROJECT_ID))
                .thenReturn(Optional.of(firstScenario));
        when(scenarioRepository.findByIdAndProjectId(SECOND_SCENARIO_ID, PROJECT_ID))
                .thenReturn(Optional.of(secondScenario));
        when(renderer.render(any())).thenReturn(new byte[] { 1, 2, 3, 4 });
    }

    @Test
    void refreshesSelectedScenarioUploadingBeforeSwappingAndDeletingOldKey() {
        service.refreshCover(PROJECT_ID, FIRST_SCENARIO_ID);

        ArgumentCaptor<String> key = ArgumentCaptor.forClass(String.class);
        InOrder order = inOrder(storage, projectRepository);
        order.verify(storage).put(key.capture(), eq(new byte[] { 1, 2, 3, 4 }), eq("image/svg+xml"));
        order.verify(projectRepository).saveAndFlush(project);
        order.verify(storage).delete(OLD_KEY);
        assertThat(key.getValue()).matches("covers/42/4/[0-9a-f-]{36}\\.svg");
        assertThat(project.getCoverImageKey()).isEqualTo(key.getValue());
    }

    @Test
    void ignoresGraphSavesForNonSelectedScenarios() {
        service.refreshCover(PROJECT_ID, SECOND_SCENARIO_ID);

        verifyNoInteractions(renderer, storage);
        verify(projectRepository, never()).saveAndFlush(any());
        assertThat(project.getCoverImageKey()).isEqualTo(OLD_KEY);
    }

    @Test
    void clearsCoverAndDeletesOldObjectWhenSelectedScenarioIsEmpty() {
        Scenario emptyScenario = new Scenario(project, "Empty", null);
        ReflectionTestUtils.setField(emptyScenario, "id", FIRST_SCENARIO_ID);
        when(scenarioRepository.findByIdAndProjectId(FIRST_SCENARIO_ID, PROJECT_ID))
                .thenReturn(Optional.of(emptyScenario));

        service.refreshCover(PROJECT_ID, FIRST_SCENARIO_ID);

        verifyNoInteractions(renderer);
        verify(storage, never()).put(anyString(), any(), anyString());
        verify(projectRepository).saveAndFlush(project);
        verify(storage).delete(OLD_KEY);
        assertThat(project.getCoverImageKey()).isNull();
    }

    @Test
    void keepsPreviousValidCoverAndSkipsCleanupDeleteWhenUploadFails() {
        doThrow(new StorageUnavailableException(new RuntimeException("down")))
                .when(storage).put(anyString(), any(), anyString());

        service.refreshCover(PROJECT_ID, FIRST_SCENARIO_ID);

        verify(projectRepository, never()).saveAndFlush(any());
        verify(storage, never()).delete(anyString());
        assertThat(project.getCoverImageKey()).isEqualTo(OLD_KEY);

        doThrow(new IllegalStateException("render failure")).when(renderer).render(any());
        service.refreshCover(PROJECT_ID, FIRST_SCENARIO_ID);
        assertThat(project.getCoverImageKey()).isEqualTo(OLD_KEY);
    }

    @Test
    void deletesNewlyUploadedObjectWhenDatabaseSwapFails() {
        when(projectRepository.saveAndFlush(project))
                .thenThrow(new DataAccessResourceFailureException("db unavailable"));

        service.refreshCover(PROJECT_ID, FIRST_SCENARIO_ID);

        verify(storage).delete(startsWith("covers/42/"));
        verify(storage, never()).delete(OLD_KEY);
    }

    @Test
    void discardsStaleRenderedCoverWhenRevisionAdvancedBeforeSwap() {
        Scenario newerRevision = new Scenario(project, "Cold cache", null);
        ReflectionTestUtils.setField(newerRevision, "id", FIRST_SCENARIO_ID);
        ReflectionTestUtils.setField(newerRevision, "revision", firstScenario.getRevision() + 1);
        when(scenarioRepository.findByIdAndProjectId(FIRST_SCENARIO_ID, PROJECT_ID))
                .thenReturn(Optional.of(firstScenario))
                .thenReturn(Optional.of(newerRevision));

        service.refreshCover(PROJECT_ID, FIRST_SCENARIO_ID);

        verify(projectRepository, never()).saveAndFlush(any());
        verify(storage).delete(startsWith("covers/42/"));
        verify(storage, never()).delete(OLD_KEY);
        assertThat(project.getCoverImageKey()).isEqualTo(OLD_KEY);
    }

    @Test
    void selectsAnotherScenarioRetiresOldImageAndGeneratesNewThumbnail() {
        Project updated = service.selectCoverScenario(OWNER_EMAIL, PROJECT_ID, SECOND_SCENARIO_ID);

        assertThat(updated.getCoverScenarioId()).isEqualTo(SECOND_SCENARIO_ID);
        assertThat(updated.getCoverImageKey()).matches("covers/42/4/[0-9a-f-]{36}\\.svg").isNotEqualTo(OLD_KEY);
        verify(storage).delete(OLD_KEY);
    }

    @Test
    void persistsNewSelectionWithLogoFallbackWhenStorageIsUnavailable() {
        doThrow(new StorageUnavailableException(new RuntimeException("down")))
                .when(storage).put(anyString(), any(), anyString());

        Project updated = service.selectCoverScenario(OWNER_EMAIL, PROJECT_ID, SECOND_SCENARIO_ID);

        assertThat(updated.getCoverScenarioId()).isEqualTo(SECOND_SCENARIO_ID);
        assertThat(updated.getCoverImageKey()).isNull();
    }

    @Test
    void keepsExistingCoverWhenReselectingSameScenarioDuringStorageOutage() {
        doThrow(new StorageUnavailableException(new RuntimeException("down")))
                .when(storage).put(anyString(), any(), anyString());

        Project updated = service.selectCoverScenario(OWNER_EMAIL, PROJECT_ID, FIRST_SCENARIO_ID);

        assertThat(updated.getCoverScenarioId()).isEqualTo(FIRST_SCENARIO_ID);
        assertThat(updated.getCoverImageKey()).isEqualTo(OLD_KEY);
    }

    @Test
    void rejectsNullScenarioIdForeignProjectOrForeignScenarioOnSelection() {
        assertThatThrownBy(() -> service.selectCoverScenario(OWNER_EMAIL, PROJECT_ID, null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Cover scenario id is required");

        when(projectService.lockOwnProject(OWNER_EMAIL, 999L)).thenThrow(new NotFoundException("Project not found"));
        assertThatThrownBy(() -> service.selectCoverScenario(OWNER_EMAIL, 999L, FIRST_SCENARIO_ID))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Project not found");

        when(scenarioRepository.findByIdAndProjectId(999L, PROJECT_ID)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.selectCoverScenario(OWNER_EMAIL, PROJECT_ID, 999L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Scenario not found");
    }

    @Test
    void readsCurrentCoverWithVersionOrReturnsEmptyWhenAbsent() {
        when(storage.get(OLD_KEY)).thenReturn(Optional.of(new StoredObject(new byte[] { 9, 8 }, "image/svg+xml")));

        assertThat(service.read(project)).hasValueSatisfying(cover -> {
            assertThat(cover.version()).isEqualTo("11111111-1111-1111-1111-111111111111");
            assertThat(cover.image().content()).containsExactly(9, 8);
        });

        project.replaceCoverImageKey(null);
        assertThat(service.read(project)).isEmpty();
    }

    @Test
    void removesOnlyUnreferencedCoverObjectsOnStartupAndSurvivesOutage() {
        when(projectRepository.findCoverImageKeys()).thenReturn(Set.of(OLD_KEY));
        when(storage.keys("covers/")).thenReturn(List.of(OLD_KEY, "covers/99/orphan.png"));

        service.afterSingletonsInstantiated();

        verify(storage).delete("covers/99/orphan.png");
        verify(storage, never()).delete(OLD_KEY);

        reset(storage);
        when(storage.keys("covers/")).thenThrow(new StorageUnavailableException(new RuntimeException("down")));
        service.removeOrphans();
        verify(storage, never()).delete(anyString());
    }

    @Test
    void redrawsCoversOfAnOlderStyleOnStartupOnlyWhileStorageAnswers() {
        when(projectRepository.findAllWithCoverImageNotLike("covers/%/4/%")).thenReturn(List.of(project));
        when(storage.keys("covers/")).thenThrow(new StorageUnavailableException(new RuntimeException("down")));
        service.afterSingletonsInstantiated();
        assertThat(project.getCoverImageKey()).isEqualTo(OLD_KEY);

        reset(storage);
        service.afterSingletonsInstantiated();

        assertThat(project.getCoverImageKey()).startsWith("covers/42/4/");
        verify(storage).delete(OLD_KEY);
    }

    private static void addHttpComponent(Scenario scenario) {
        ComponentTemplate template = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        scenario.replaceGraph(
                scenario.getRevision(),
                List.of(new ComponentDraft(UUID.randomUUID(), "http-service", "api", 100, 100,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(),
                null,
                Map.of("http-service", template));
    }
}
