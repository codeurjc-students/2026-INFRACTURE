package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.AccountProjectControl.OwnerDeletionSummary;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.DeletionWorkEvent;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

class DeletionServiceTests {

    private static final Instant NOW = Instant.parse("2026-12-12T10:00:00Z");
    private static final String COVER_KEY = "covers/5/old.svg";

    private final ProjectRepository projects = mock(ProjectRepository.class);
    private final ScenarioRepository scenarios = mock(ScenarioRepository.class);
    private final ProjectService projectService = mock(ProjectService.class);
    private final ProjectCoverService covers = mock(ProjectCoverService.class);
    private final UserService users = mock(UserService.class);
    private final ScenarioExecutionControl executions = mock(ScenarioExecutionControl.class);
    private final ObjectStorage storage = mock(ObjectStorage.class);
    private final ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
    private final PlatformTransactionManager transactionManager = mock(PlatformTransactionManager.class);
    private final DeletionService service = new DeletionService(projects, scenarios, projectService, covers, users,
            executions, storage, eventPublisher, Clock.fixed(NOW, ZoneOffset.UTC), transactionManager);

    private final User alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
    private final Project project = new Project(alice, "Cache lab", null);
    private final Scenario first = scenario(1L);
    private final Scenario second = scenario(2L);

    @BeforeEach
    void ownProjectWithTheFirstScenarioAsCover() {
        ReflectionTestUtils.setField(alice, "id", 7L);
        ReflectionTestUtils.setField(project, "id", 5L);
        project.selectCoverScenario(1L);
        project.replaceCoverImageKey(COVER_KEY);
        when(users.requireActiveLockedUser(7L)).thenReturn(alice);
        when(users.lockUser(7L)).thenReturn(alice);
        when(projects.findOwnerIdById(5L)).thenReturn(Optional.of(7L));
        when(projects.findWithLockByIdAndOwnerId(5L, 7L)).thenReturn(Optional.of(project));
        when(projects.findForDeletion(5L, 7L)).thenReturn(Optional.of(project));
        when(scenarios.findForDeletion(1L, 5L)).thenReturn(Optional.of(first));
        when(scenarios.findForDeletion(2L, 5L)).thenReturn(Optional.of(second));
    }

    @Test
    void deletingTheCoverScenarioSelectsTheOldestRemainingOneAndKeepsTheImageKeyToRemoveIt() {
        when(scenarios.findFirstByProjectIdAndDeletionRequestedAtIsNullOrderByCreatedAtAscIdAsc(5L))
                .thenReturn(Optional.of(second));

        service.requestScenarioDeletion(7L, 5L, 1L);

        assertThat(project.getCoverScenarioId()).isEqualTo(2L);
        assertThat(project.getCoverImageKey()).isNull();
        assertThat(first.getRetiredCoverKey()).isEqualTo(COVER_KEY);
        verify(executions).requestStop(Set.of(1L));
        verify(covers).refreshCover(5L, 2L);
        verifyNoInteractions(storage);
    }

    @Test
    void deletingAnotherScenarioKeepsTheCover() {
        service.requestScenarioDeletion(7L, 5L, 2L);

        assertThat(project.getCoverScenarioId()).isEqualTo(1L);
        assertThat(project.getCoverImageKey()).isEqualTo(COVER_KEY);
        assertThat(second.getRetiredCoverKey()).isNull();
        verifyNoInteractions(covers);
    }

    @Test
    void repeatingTheRequestKeepsTheImageKeyAndClearsTheError() {
        service.requestScenarioDeletion(7L, 5L, 1L);
        ReflectionTestUtils.setField(first, "deletionError", "volume in use");

        service.requestScenarioDeletion(7L, 5L, 1L);

        assertThat(first.getRetiredCoverKey()).isEqualTo(COVER_KEY);
        assertThat(first.getDeletionError()).isNull();
    }

    @Test
    void deletingAProjectHidesEveryScenarioAndStopsTheExperimentOfAnyOfThem() {
        when(scenarios.findAllForDeletion(5L)).thenReturn(List.of(first, second));

        service.requestProjectDeletion(7L, 5L);

        assertThat(List.of(project, first, second)).extracting("deletionRequestedAt").containsOnly(NOW);
        assertThat(project.getCoverScenarioId()).isNull();
        assertThat(first.getRetiredCoverKey()).isEqualTo(COVER_KEY);
        verify(executions).requestStop(List.of(1L, 2L));
    }

    @Test
    void deletesNothingUntilDockerIsCleanAndShowsWhyItWaitsForTheOwner() {
        pending(first);
        when(executions.isReserved(1L)).thenReturn(true);

        service.completePending();
        verify(scenarios, never()).recordDeletionError(anyLong(), any());

        when(executions.blockedCleanup(1L)).thenReturn(Optional.of("volume in use"));
        service.completePending();
        verify(scenarios).recordDeletionError(1L, "volume in use");

        verifyNoInteractions(storage);
        verify(executions, never()).deleteHistory(any());
        verify(scenarios, never()).deleteRow(any());
    }

    @Test
    void removesTheImageBeforeTheRowThatRemembersIt() {
        first.retireCover(COVER_KEY);
        pending(first);

        service.completePending();

        InOrder order = inOrder(storage, executions, scenarios, projects);
        order.verify(storage).delete(COVER_KEY);
        order.verify(executions).deleteHistory(1L);
        order.verify(scenarios).deleteRow(1L);
        order.verify(projects).deletePendingWithoutScenarios();
    }

    @Test
    void aFailureKeepsItsScenarioForTheNextAttemptAndDoesNotHoldUpTheOthers() {
        first.retireCover(COVER_KEY);
        Scenario third = scenario(3L);
        pending(first, second, third);
        doThrow(new StorageUnavailableException(new RuntimeException("down"))).doNothing()
                .when(storage).delete(anyString());
        doThrow(new QueryTimeoutException("slow")).doNothing().when(executions).deleteHistory(2L);

        service.completePending();

        verify(scenarios).recordDeletionError(1L, DeletionService.INCOMPLETE);
        verify(scenarios).recordDeletionError(2L, DeletionService.INCOMPLETE);
        verify(scenarios, never()).deleteRow(1L);
        verify(scenarios, never()).deleteRow(2L);
        verify(scenarios).deleteRow(3L);

        service.completePending();

        verify(scenarios).deleteRow(1L);
        verify(scenarios).deleteRow(2L);
    }

    @Test
    void marksEveryProjectAndScenarioOfAnOwnerAndRetiresTheirCovers() {
        Project emptyProject = new Project(alice, "Empty", null);
        ReflectionTestUtils.setField(emptyProject, "id", 6L);
        ReflectionTestUtils.setField(second, "deletionError", "previous error");
        when(projects.findAllForDeletionByOwnerId(7L)).thenReturn(List.of(project, emptyProject));
        when(scenarios.findAllForDeletion(5L)).thenReturn(List.of(first, second));
        when(scenarios.findAllForDeletion(6L)).thenReturn(List.of());

        service.requestDeletionForOwner(7L, NOW);

        assertThat(List.of(project, emptyProject, first, second)).extracting("deletionRequestedAt").containsOnly(NOW);
        assertThat(project.getCoverScenarioId()).isNull();
        assertThat(project.getCoverImageKey()).isNull();
        assertThat(first.getRetiredCoverKey()).isEqualTo(COVER_KEY);
        assertThat(second.getDeletionError()).isNull();
        verifyNoInteractions(executions);
    }

    @Test
    void summarizesRemainingProjectsAndErrorsByOwnerId() {
        ProjectRepository.OwnerDeletionRow row = mock(ProjectRepository.OwnerDeletionRow.class);
        when(row.getOwnerId()).thenReturn(7L);
        when(row.getRemainingProjects()).thenReturn(2L);
        when(row.getError()).thenReturn("volume in use");
        when(projects.findOwnerDeletionSummaries(List.of(7L, 8L))).thenReturn(List.of(row));

        assertThat(service.pendingDeletionSummaries(List.of())).isEmpty();
        assertThat(service.pendingDeletionSummaries(List.of(7L, 8L)))
                .isEqualTo(Map.of(7L, new OwnerDeletionSummary(2L, "volume in use")));
    }

    @Test
    void adminDeletesProjectOfInactiveOwnerFollowingGlobalLockOrder() {
        alice.setActive(false);
        when(scenarios.findAllForDeletion(5L)).thenReturn(List.of(first, second));

        service.requestAdminProjectDeletion(5L);

        InOrder order = inOrder(projects, users, scenarios, executions);
        order.verify(projects).findOwnerIdById(5L);
        order.verify(users).lockUser(7L);
        order.verify(projects).findForDeletion(5L, 7L);
        order.verify(scenarios).findAllForDeletion(5L);
        order.verify(executions).requestStop(List.of(1L, 2L));
        assertThat(List.of(project, first, second)).extracting("deletionRequestedAt").containsOnly(NOW);
        assertThat(first.getRetiredCoverKey()).isEqualTo(COVER_KEY);
        verify(users, never()).requireActiveLockedUser(anyLong());
    }

    @Test
    void adminDeletesCoverScenarioReplacesCoverAndRefreshesAfterCommit() {
        alice.setActive(false);
        when(scenarios.findFirstByProjectIdAndDeletionRequestedAtIsNullOrderByCreatedAtAscIdAsc(5L))
                .thenReturn(Optional.of(second));

        service.requestAdminScenarioDeletion(5L, 1L);

        InOrder order = inOrder(projects, users, scenarios, executions, transactionManager, covers);
        order.verify(projects).findOwnerIdById(5L);
        order.verify(users).lockUser(7L);
        order.verify(projects).findWithLockByIdAndOwnerId(5L, 7L);
        order.verify(scenarios).findForDeletion(1L, 5L);
        order.verify(executions).requestStop(Set.of(1L));
        order.verify(transactionManager).commit(any());
        order.verify(covers).refreshCover(5L, 2L);
        assertThat(project.getCoverScenarioId()).isEqualTo(2L);
        assertThat(first.getRetiredCoverKey()).isEqualTo(COVER_KEY);
    }

    @Test
    void adminDeletionRejectsMissingProjectAndListsPendingDeletions() {
        when(projects.findOwnerIdById(99L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.requestAdminProjectDeletion(99L)).isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.requestAdminScenarioDeletion(99L, 1L)).isInstanceOf(NotFoundException.class);

        List<AdminPendingProjectDeletion> pendingProjects = List.of(
                new AdminPendingProjectDeletion(5L, "Cache lab", "alice", null));
        List<PendingDeletion> pendingScenarios = List.of(new PendingDeletion(1L, "Scenario 1", "volume in use"));
        when(projects.findAdminPendingDeletions()).thenReturn(pendingProjects);
        when(projectService.getAdminProject(5L)).thenReturn(project);
        when(scenarios.findPendingDeletions(5L)).thenReturn(pendingScenarios);

        assertThat(service.getAdminPendingProjects()).isSameAs(pendingProjects);
        assertThat(service.getAdminPendingScenarios(5L)).isSameAs(pendingScenarios);
    }

    @Test
    void publishesDeletionWorkOnScenarioAndProjectRequestsAndReportsActionableWork() {
        when(scenarios.findAllForDeletion(5L)).thenReturn(List.of(first));

        service.requestScenarioDeletion(7L, 5L, 2L);
        service.requestProjectDeletion(7L, 5L);

        verify(eventPublisher, org.mockito.Mockito.times(2)).publishEvent(new DeletionWorkEvent());

        pending();
        assertThat(service.completePending()).isFalse();

        pending(first);
        when(executions.isReserved(1L)).thenReturn(true);
        when(executions.blockedCleanup(1L)).thenReturn(Optional.empty());
        assertThat(service.completePending()).isTrue();

        when(executions.blockedCleanup(1L)).thenReturn(Optional.of("volume in use"));
        assertThat(service.completePending()).isFalse();

        when(executions.isReserved(1L)).thenReturn(false);
        ReflectionTestUtils.setField(first, "retiredCoverKey", COVER_KEY);
        doThrow(new StorageUnavailableException(new RuntimeException("down"))).when(storage).delete(COVER_KEY);
        assertThat(service.completePending()).isTrue();
    }

    private void pending(Scenario... found) {
        when(scenarios.findAllByDeletionRequestedAtIsNotNullOrderById()).thenReturn(List.of(found));
    }

    private Scenario scenario(Long id) {
        Scenario scenario = new Scenario(project, "Scenario " + id, null);
        ReflectionTestUtils.setField(scenario, "id", id);
        return scenario;
    }
}
