package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.PublicProject;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

class ProjectServiceTests {

    private static final ValidatorFactory VALIDATORS = Validation.buildDefaultValidatorFactory();
    private static final String OWNER_EMAIL = "alice@example.com";
    private static final Instant FIXED_NOW = Instant.parse("2026-10-20T12:00:00Z");

    private final ProjectRepository repository = mock(ProjectRepository.class);
    private final UserService userService = mock(UserService.class);
    private final Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private final ProjectService service =
            new ProjectService(repository, userService, VALIDATORS.getValidator(), clock);
    private final User owner = new User("alice", "hash", OWNER_EMAIL, "Alice", UserRole.USER);

    @AfterAll
    static void closeValidatorFactory() {
        VALIDATORS.close();
    }

    @BeforeEach
    void identifyOwner() {
        owner.setId(7L);
        when(userService.getUserByEmail(OWNER_EMAIL)).thenReturn(owner);
        when(userService.requireActiveLockedUser(OWNER_EMAIL)).thenReturn(owner);
        when(repository.save(any(Project.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(repository.saveAndFlush(any(Project.class))).thenAnswer(invocation -> invocation.getArgument(0));
    }

    @Test
    void createsPrivateProjectOwnedBySessionUserWithNormalizedDetails() {
        Project created = service.createProject(OWNER_EMAIL, "  Cache lab  ", "   ");

        assertThat(created.getOwner()).isSameAs(owner);
        assertThat(created.getName()).isEqualTo("Cache lab");
        assertThat(created.getDescription()).isNull();
        assertThat(created.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(created.getPublishedAt()).isNull();
        verify(userService).requireActiveLockedUser(OWNER_EMAIL);
        verify(repository).save(created);
    }

    @ParameterizedTest
    @ValueSource(strings = { "", "   " })
    void rejectsBlankNameWithoutSaving(String name) {
        assertThatThrownBy(() -> service.createProject(OWNER_EMAIL, name, "Description"))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining("Project name is required");
        verify(repository, never()).save(any());
    }

    @Test
    void rejectsNameAndDescriptionAboveTheirLimits() {
        assertThatThrownBy(() -> service.createProject(OWNER_EMAIL, "n".repeat(31), null))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining("at most 30 characters");
        assertThatThrownBy(() -> service.createProject(OWNER_EMAIL, "Lab", "d".repeat(281)))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining("at most 280 characters");
        verify(repository, never()).save(any());
    }

    @Test
    void countsCharactersRatherThanUtf16UnitsAtTheLimits() {
        Project created = service.createProject(OWNER_EMAIL, "🚀".repeat(30), "é".repeat(280));

        assertThat(created.getName()).hasSize(60);
        verify(repository).save(created);
    }

    @Test
    void listsOnlyProjectsOfTheSessionUser() {
        PageRequest pageable = PageRequest.of(1, 10);
        Page<Project> page = new PageImpl<>(List.of(new Project(owner, "Lab", null)), pageable, 11);
        when(repository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(7L, pageable)).thenReturn(page);

        assertThat(service.getOwnProjects(OWNER_EMAIL, pageable)).isSameAs(page);
    }

    @Test
    void treatsProjectsOfOtherAccountsAsNotFound() {
        when(repository.findByIdAndOwnerId(99L, 7L)).thenReturn(Optional.empty());
        when(repository.findWithLockByIdAndOwnerId(99L, 7L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getOwnProject(OWNER_EMAIL, 99L))
                .isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.updateProject(OWNER_EMAIL, 99L, "Taken over", null))
                .isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.changeVisibility(OWNER_EMAIL, 99L, ProjectVisibility.PUBLIC))
                .isInstanceOf(NotFoundException.class);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void updatesNameAndDescriptionOfOwnProject() {
        Project existing = new Project(owner, "Old name", "Old description");
        when(repository.findWithLockByIdAndOwnerId(3L, 7L)).thenReturn(Optional.of(existing));

        Project updated = service.updateProject(OWNER_EMAIL, 3L, " New name ", " New description ");

        assertThat(updated.getName()).isEqualTo("New name");
        assertThat(updated.getDescription()).isEqualTo("New description");
        assertThat(updated.getOwner()).isSameAs(owner);
        verify(repository).saveAndFlush(existing);
    }

    @Test
    void rejectsInvalidUpdateWithoutSaving() {
        when(repository.findWithLockByIdAndOwnerId(3L, 7L)).thenReturn(Optional.of(new Project(owner, "Lab", null)));

        assertThatThrownBy(() -> service.updateProject(OWNER_EMAIL, 3L, " ", null))
                .isInstanceOf(ConstraintViolationException.class);
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void publishesAndWithdrawsOwnProjectReversibly() {
        Project existing = new Project(owner, "Cache lab", null);
        when(repository.findWithLockByIdAndOwnerId(3L, 7L)).thenReturn(Optional.of(existing));

        Project published = service.changeVisibility(OWNER_EMAIL, 3L, ProjectVisibility.PUBLIC);
        assertThat(published.getVisibility()).isEqualTo(ProjectVisibility.PUBLIC);
        assertThat(published.getPublishedAt()).isEqualTo(FIXED_NOW);

        // Publishing an already public project keeps its original publication timestamp.
        ProjectService laterService = new ProjectService(repository, userService, VALIDATORS.getValidator(),
                Clock.fixed(FIXED_NOW.plusSeconds(60), ZoneOffset.UTC));
        Project republished = laterService.changeVisibility(OWNER_EMAIL, 3L, ProjectVisibility.PUBLIC);
        assertThat(republished.getPublishedAt()).isEqualTo(FIXED_NOW);

        Project withdrawn = laterService.changeVisibility(OWNER_EMAIL, 3L, ProjectVisibility.PRIVATE);
        assertThat(withdrawn.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(withdrawn.getPublishedAt()).isNull();

        Project publishedAgain = laterService.changeVisibility(OWNER_EMAIL, 3L, ProjectVisibility.PUBLIC);
        assertThat(publishedAgain.getVisibility()).isEqualTo(ProjectVisibility.PUBLIC);
        assertThat(publishedAgain.getPublishedAt()).isEqualTo(FIXED_NOW.plusSeconds(60));
    }

    @Test
    void rejectsNullVisibilityWithoutSaving() {
        assertThatThrownBy(() -> service.changeVisibility(OWNER_EMAIL, 3L, null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessageContaining("visibility is required");
        verify(repository, never()).saveAndFlush(any());
    }

    // What each filter matches is proven against PostgreSQL in ProjectPersistenceIntegrationTests.
    @ParameterizedTest
    @CsvSource(nullValues = "none", value = { "none,RECENT", "TRENDING,TRENDING", "NAME,NAME", "LOAD,LOAD" })
    void searchesPublicProjectsAndKeepsTheOrderAndTheScenarioFound(PublicProjectSort sort, String order) {
        Project first = mock(Project.class);
        Project second = mock(Project.class);
        when(first.getId()).thenReturn(1L);
        when(second.getId()).thenReturn(2L);
        PageRequest page = PageRequest.of(1, 3);
        List<PublicProjectRow> rows = List.of(row(2L, 20L, "Busy"), row(3L, 30L, "Withdrawn meanwhile"),
                row(1L, null, null));
        Instant expectedSince = clock.instant().minus(ProjectStarService.TRENDING_WINDOW);
        when(repository.searchPublicProjects("alice", "%lab%", "REDIS,REDIS", 0L, order, expectedSince, page))
                .thenReturn(new PageImpl<>(rows, page, 9));
        when(repository.findPublicProjectsByIds(List.of(2L, 3L, 1L))).thenReturn(List.of(first, second));

        Page<PublicProject> found = service.getPublicProjects(" ALICE ", " Lab ",
                List.of(ComponentType.REDIS, ComponentType.REDIS), sort, null, page);

        assertThat(found.getContent()).containsExactly(new PublicProject(second, 20L, "Busy"),
                new PublicProject(first, null, null));
        assertThat(found.getTotalElements()).isEqualTo(9);
    }

    @Test
    void passesFollowerIdWhenFilteringPublicProjectsByFollowing() {
        Project project = mock(Project.class);
        when(project.getId()).thenReturn(4L);
        PageRequest page = PageRequest.of(0, 10);
        List<PublicProjectRow> rows = List.of(row(4L, 40L, "Main"));
        Instant expectedSince = clock.instant().minus(ProjectStarService.TRENDING_WINDOW);
        when(repository.searchPublicProjects("", "", "", 42L, "RECENT", expectedSince, page))
                .thenReturn(new PageImpl<>(rows, page, 1));
        when(repository.findPublicProjectsByIds(List.of(4L))).thenReturn(List.of(project));

        Page<PublicProject> found = service.getPublicProjects(null, null, null, PublicProjectSort.RECENT, 42L, page);

        assertThat(found.getContent()).containsExactly(new PublicProject(project, 40L, "Main"));
    }

    private static PublicProjectRow row(Long projectId, Long scenarioId, String scenarioName) {
        PublicProjectRow row = mock(PublicProjectRow.class);
        when(row.getProjectId()).thenReturn(projectId);
        when(row.getScenarioId()).thenReturn(scenarioId);
        when(row.getScenarioName()).thenReturn(scenarioName);
        return row;
    }

    @Test
    void loadsPublicProjectOrThrowsNotFound() {
        Project existing = new Project(owner, "Public lab", null);
        when(repository.findPublicProjectById(5L)).thenReturn(Optional.of(existing));
        when(repository.findPublicProjectById(6L)).thenReturn(Optional.empty());

        assertThat(service.getPublicProject(5L)).isSameAs(existing);
        assertThatThrownBy(() -> service.getPublicProject(6L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Project not found");
    }

    @Test
    void searchesAdminProjectsWithEscapedQueryVisibilityAndSort() {
        Page<Project> page = new PageImpl<>(List.of());
        when(repository.searchAdminProjects(eq(ProjectVisibility.PRIVATE), eq("%100\\%\\_\\\\lab%"),
                any(Pageable.class)))
                .thenReturn(page);
        when(repository.searchAdminProjects(eq(null), eq(""), any(Pageable.class))).thenReturn(page);

        assertThat(service.searchAdminProjects(" 100%_\\Lab ", ProjectVisibility.PRIVATE, AdminProjectSort.NAME,
                PageRequest.of(1, 10))).isSameAs(page);

        ArgumentCaptor<Pageable> nameSort = ArgumentCaptor.forClass(Pageable.class);
        verify(repository).searchAdminProjects(eq(ProjectVisibility.PRIVATE), eq("%100\\%\\_\\\\lab%"),
                nameSort.capture());
        assertThat(nameSort.getValue().getPageNumber()).isEqualTo(1);
        assertThat(nameSort.getValue().getSort()).isEqualTo(
                Sort.by(Sort.Order.asc("name").ignoreCase(), Sort.Order.asc("id")));

        assertThat(service.searchAdminProjects("   ", null, null, PageRequest.of(0, 10))).isSameAs(page);
        ArgumentCaptor<Pageable> defaultSort = ArgumentCaptor.forClass(Pageable.class);
        verify(repository).searchAdminProjects(eq(null), eq(""), defaultSort.capture());
        assertThat(defaultSort.getValue().getSort()).isEqualTo(
                Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id")));
    }

    @Test
    void rejectsInvalidAdminProjectSortValue() {
        assertThat(AdminProjectSort.fromValue(null)).isEqualTo(AdminProjectSort.RECENT);
        assertThat(AdminProjectSort.fromValue(" name ")).isEqualTo(AdminProjectSort.NAME);
        assertThatThrownBy(() -> AdminProjectSort.fromValue("owner"))
                .isInstanceOf(InvalidDataException.class)
                .hasMessageContaining("Invalid sort option");
    }

    @Test
    void loadsAndIdempotentlyUnpublishesAnyProjectAsAdminPreservingOwner() {
        Project existing = new Project(owner, "Public lab", "Description");
        existing.publish(FIXED_NOW);
        when(repository.findAdminProjectById(5L)).thenReturn(Optional.of(existing));
        when(repository.findAdminProjectById(6L)).thenReturn(Optional.empty());
        when(repository.findWithLockByIdAndDeletionRequestedAtIsNull(5L)).thenReturn(Optional.of(existing));
        when(repository.findWithLockByIdAndDeletionRequestedAtIsNull(6L)).thenReturn(Optional.empty());

        assertThat(service.getAdminProject(5L)).isSameAs(existing);
        assertThatThrownBy(() -> service.getAdminProject(6L)).isInstanceOf(NotFoundException.class);

        Project unpublished = service.unpublishAsAdmin(5L);
        assertThat(unpublished.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(unpublished.getPublishedAt()).isNull();
        assertThat(unpublished.getOwner()).isSameAs(owner);
        assertThat(unpublished.getName()).isEqualTo("Public lab");
        verify(repository).unpin(5L);

        // Repeating unpublish on an already private project stays PRIVATE without error.
        Project stillPrivate = service.unpublishAsAdmin(5L);
        assertThat(stillPrivate.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(stillPrivate.getPublishedAt()).isNull();

        assertThatThrownBy(() -> service.unpublishAsAdmin(6L)).isInstanceOf(NotFoundException.class);
    }

    @Test
    void pinsProjectsInTheGivenOrderAfterLockingTheOwner() {
        when(repository.countOwnPublic(List.of(9L, 4L), 7L)).thenReturn(2L);

        service.pinProjects(7L, List.of(9L, 4L));

        InOrder order = inOrder(userService, repository);
        order.verify(userService).requireActiveLockedUser(7L);
        order.verify(repository).countOwnPublic(List.of(9L, 4L), 7L);
        order.verify(repository).unpinAll(7L);
        order.verify(repository).pin(9L, 1);
        order.verify(repository).pin(4L, 2);
        order.verify(repository).findPinned(7L);
    }

    @Test
    void refusesToPinTooManyRepeatedMissingForeignOrPrivateProjects() {
        assertThatThrownBy(() -> service.pinProjects(7L, null)).isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.pinProjects(7L, Arrays.asList(1L, null)))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.pinProjects(7L, List.of(1L, 1L))).isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.pinProjects(7L, List.of(1L, 2L, 3L, 4L)))
                .isInstanceOf(InvalidDataException.class).hasMessage("At most 3 projects can be pinned");
        when(repository.countOwnPublic(List.of(1L, 2L), 7L)).thenReturn(1L);
        assertThatThrownBy(() -> service.pinProjects(7L, List.of(1L, 2L))).isInstanceOf(NotFoundException.class);

        verify(repository, never()).unpinAll(any());
    }
}
