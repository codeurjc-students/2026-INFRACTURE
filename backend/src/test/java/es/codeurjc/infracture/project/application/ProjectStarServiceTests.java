package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.ProjectStarService.ProjectStarCounts;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectStarHistory;
import es.codeurjc.infracture.project.domain.ProjectStarHistory.Point;
import es.codeurjc.infracture.project.domain.PublicProject;
import es.codeurjc.infracture.project.domain.StarHistoryGrouping;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository.ProjectStarCountRow;
import es.codeurjc.infracture.project.persistence.ProjectRepository.ProjectStarDayRow;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InOrder;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.test.util.ReflectionTestUtils;

class ProjectStarServiceTests {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-28T12:00:00Z");

    private final ProjectRepository repository = mock(ProjectRepository.class);
    private final UserService userService = mock(UserService.class);
    private final Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private final ProjectStarService service = new ProjectStarService(repository, userService, clock);

    private User alice;
    private User bob;
    private Project alicePublic;

    @BeforeEach
    void setUp() {
        alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        alice.setId(1L);
        bob = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        bob.setId(2L);
        alicePublic = new Project(alice, "Cache lab", "Shared");
        alicePublic.publish(FIXED_NOW.minusSeconds(60));
        ReflectionTestUtils.setField(alicePublic, "id", 10L);
        when(userService.requireActiveLockedUser(2L)).thenReturn(bob);
        when(userService.requireActiveLockedUser(1L)).thenReturn(alice);
    }

    @Test
    void starsPublicProjectOfAnotherAccountInGlobalLockOrder() {
        when(repository.findWithShareLockById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStars(10L)).thenReturn(3L);

        ProjectStarState state = service.star(2L, 10L);

        assertThat(state).isEqualTo(new ProjectStarState(3L, true));
        InOrder order = inOrder(userService, repository);
        order.verify(userService).requireActiveLockedUser(2L);
        order.verify(repository).findWithShareLockById(10L);
        order.verify(repository).insertStarIfAbsent(2L, 10L, FIXED_NOW);
        order.verify(repository).countActiveStars(10L);
    }

    @Test
    void rejectsStarringOwnPublicProjectWithConflict() {
        when(repository.findWithShareLockById(10L)).thenReturn(Optional.of(alicePublic));

        assertThatThrownBy(() -> service.star(1L, 10L))
                .isInstanceOf(ConflictException.class)
                .hasMessage("You cannot star your own project");
        verify(repository, never()).insertStarIfAbsent(any(), any(), any());
    }

    @Test
    void rejectsStarringPrivateMissingOrInactiveOwnerProjectsAsNotFound() {
        Project privateProject = new Project(alice, "Private", null);
        ReflectionTestUtils.setField(privateProject, "id", 11L);
        when(repository.findWithShareLockById(11L)).thenReturn(Optional.of(privateProject));
        when(repository.findWithShareLockById(99L)).thenReturn(Optional.empty());

        User inactiveOwner = new User("charlie", "hash", "charlie@example.com", "Charlie", UserRole.USER);
        inactiveOwner.setId(3L);
        inactiveOwner.setActive(false);
        Project inactiveOwnerProject = new Project(inactiveOwner, "Inactive", null);
        inactiveOwnerProject.publish(FIXED_NOW);
        ReflectionTestUtils.setField(inactiveOwnerProject, "id", 12L);
        when(repository.findWithShareLockById(12L)).thenReturn(Optional.of(inactiveOwnerProject));

        assertThatThrownBy(() -> service.star(2L, 11L)).isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.star(2L, 99L)).isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> service.star(2L, 12L)).isInstanceOf(NotFoundException.class);
        verify(repository, never()).insertStarIfAbsent(any(), any(), any());
    }

    @Test
    void rejectsStarringWhenActingAccountIsInactive() {
        when(userService.requireActiveLockedUser(2L))
                .thenThrow(new InsufficientAuthenticationException("Account is inactive"));

        assertThatThrownBy(() -> service.star(2L, 10L))
                .isInstanceOf(InsufficientAuthenticationException.class);
        verify(repository, never()).findWithShareLockById(any());
    }

    @Test
    void unstarsPublicProjectWithoutAcquiringLocksAndReturnsRemainingCount() {
        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStars(10L)).thenReturn(1L);

        ProjectStarState state = service.unstar(2L, 10L);

        assertThat(state).isEqualTo(new ProjectStarState(1L, false));
        verify(repository).deleteStar(2L, 10L);
        verify(userService, never()).requireActiveLockedUser(any(Long.class));
        verify(repository, never()).findWithShareLockById(any());
    }

    @Test
    void rejectsUnstarringMissingOrPrivateProjectAsNotFound() {
        when(repository.findPublicProjectById(11L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.unstar(2L, 11L)).isInstanceOf(NotFoundException.class);
        verify(repository, never()).deleteStar(any(), any());
    }

    @Test
    void readsStarStateAndAlwaysReportsFalseForOwner() {
        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.hasStar(2L, 10L)).thenReturn(true);
        when(repository.countActiveStars(10L)).thenReturn(4L);

        assertThat(service.getStar(2L, 10L)).isEqualTo(new ProjectStarState(4L, true));
        assertThat(service.getStar(1L, 10L)).isEqualTo(new ProjectStarState(4L, false));
        verify(repository, never()).hasStar(1L, 10L);
    }

    @Test
    void hidesStarCountForPrivateProjectsAndBatchesOnlyPublicProjects() {
        Project privateProject = new Project(alice, "Private", null);
        ReflectionTestUtils.setField(privateProject, "id", 11L);
        ProjectStarCountRow row = mock(ProjectStarCountRow.class);
        when(row.getProjectId()).thenReturn(10L);
        when(row.getStarCount()).thenReturn(5L);
        when(row.getRecentStarCount()).thenReturn(2L);
        Instant recentSince = FIXED_NOW.minus(Duration.ofDays(30));
        when(repository.countActiveStarsByProjectIds(List.of(10L), recentSince)).thenReturn(List.of(row));
        when(repository.countActiveStars(10L)).thenReturn(5L);

        assertThat(service.starCount(privateProject)).isZero();
        assertThat(service.starCount(alicePublic)).isEqualTo(5L);
        assertThat(service.starCounts(List.of(privateProject, alicePublic))).isEqualTo(Map.of(10L, 5L));
        assertThat(service.starTotals(List.of(privateProject, alicePublic)))
                .isEqualTo(Map.of(10L, new ProjectStarCounts(5L, 2L)));
        assertThat(service.starCounts(List.of(privateProject))).isEmpty();
    }

    @Test
    void queriesStarredProjectsWithEscapedPatternAndHydratesMatchingRows() {
        PageRequest pageable = PageRequest.of(0, 10);
        PublicProjectRow row = mock(PublicProjectRow.class);
        when(row.getProjectId()).thenReturn(10L);
        when(row.getScenarioId()).thenReturn(50L);
        when(row.getScenarioName()).thenReturn("Cover");
        when(repository.searchStarredProjects(2L, "%100\\%\\_lab%", "", "STARRED", pageable))
                .thenReturn(new PageImpl<>(List.of(row), pageable, 1));
        when(repository.findPublicProjectsByIds(List.of(10L))).thenReturn(List.of(alicePublic));

        Page<PublicProject> page = service.getStarredProjects(2L, " 100%_Lab ", null, pageable);

        assertThat(page.getContent()).containsExactly(new PublicProject(alicePublic, 50L, "Cover"));
    }

    @ParameterizedTest
    @CsvSource({
            ", RECENT",
            "'   ', RECENT",
            "recent, RECENT",
            "trending, TRENDING",
            "TRENDING, TRENDING",
            "stars, STARS",
            "STARS, STARS",
            "name, NAME",
            "load, LOAD"
    })
    void parsesPublicProjectSortValues(String raw, PublicProjectSort expected) {
        assertThat(PublicProjectSort.fromValue(raw)).isEqualTo(expected);
    }

    @ParameterizedTest
    @CsvSource({
            ", STARRED",
            "'   ', STARRED",
            "starred, STARRED",
            "STARS, STARS",
            "name, NAME"
    })
    void parsesStarredProjectSortValues(String raw, StarredProjectSort expected) {
        assertThat(StarredProjectSort.fromValue(raw)).isEqualTo(expected);
    }

    @Test
    void rejectsUnknownSortOptions() {
        assertThatThrownBy(() -> PublicProjectSort.fromValue("popular"))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> StarredProjectSort.fromValue("recent"))
                .isInstanceOf(InvalidDataException.class);
    }

    @Test
    void returnsEmptyStarHistoryWhenPublicProjectHasNoActiveStars() {
        Instant recentSince = FIXED_NOW.minus(Duration.ofDays(30));
        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStarsByUtcDay(10L, recentSince)).thenReturn(List.of());

        ProjectStarHistory history = service.getPublicStarHistory(10L);

        assertThat(history).isEqualTo(new ProjectStarHistory(StarHistoryGrouping.DAY, 0L, null, List.of()));
    }

    @Test
    void rejectsStarHistoryForMissingPrivateOrInactiveProjectsAsNotFound() {
        when(repository.findPublicProjectById(99L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.getPublicStarHistory(99L)).isInstanceOf(NotFoundException.class);
        verify(repository, never()).countActiveStarsByUtcDay(any(), any());
    }

    @Test
    void anchorsSingleStarOnTodayFromPreviousDayAtZero() {
        Instant recentSince = FIXED_NOW.minus(Duration.ofDays(30));
        LocalDate today = LocalDate.of(2026, 12, 28);
        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStarsByUtcDay(10L, recentSince))
                .thenReturn(List.of(dayRow(today, 2L, 2L)));

        ProjectStarHistory history = service.getPublicStarHistory(10L);

        assertThat(history.grouping()).isEqualTo(StarHistoryGrouping.DAY);
        assertThat(history.recentStars()).isEqualTo(2L);
        assertThat(history.firstStarDate()).isEqualTo(today);
        assertThat(history.points()).containsExactly(
                new Point(LocalDate.of(2026, 12, 27), LocalDate.of(2026, 12, 27), 0L, 0L),
                new Point(today, today, 2L, 2L));
    }

    @Test
    void groupsByDayUpTo90DaysAndPreservesPreRepublishStars() {
        Instant recentSince = FIXED_NOW.minus(Duration.ofDays(30));
        LocalDate firstDay = LocalDate.of(2026, 9, 29); // exactly 90 days before 2026-12-28
        LocalDate recentDay = LocalDate.of(2026, 12, 25);
        // Project published later than firstDay (republished scenario): history must not clip firstDay.
        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStarsByUtcDay(10L, recentSince))
                .thenReturn(List.of(dayRow(firstDay, 1L, 0L), dayRow(recentDay, 3L, 3L)));

        ProjectStarHistory history = service.getPublicStarHistory(10L);

        assertThat(history.grouping()).isEqualTo(StarHistoryGrouping.DAY);
        assertThat(history.recentStars()).isEqualTo(3L);
        assertThat(history.firstStarDate()).isEqualTo(firstDay);
        assertThat(history.points()).hasSize(92); // anchor + 91 inclusive days
        assertThat(history.points().getFirst())
                .isEqualTo(new Point(LocalDate.of(2026, 9, 28), LocalDate.of(2026, 9, 28), 0L, 0L));
        assertThat(history.points().get(1))
                .isEqualTo(new Point(firstDay, firstDay, 1L, 1L));
        assertThat(history.points().getLast())
                .isEqualTo(new Point(LocalDate.of(2026, 12, 28), LocalDate.of(2026, 12, 28), 0L, 4L));
    }

    @Test
    void groupsByMondayAlignedWeeksFrom91To540DaysWithStrictlyIncreasingToDates() {
        Instant recentSince = FIXED_NOW.minus(Duration.ofDays(30));
        // 2026-09-28 is a Monday; pick Thursday 2026-09-24 (95 days before 2026-12-28) to test mid-week anchor.
        LocalDate midWeekFirst = LocalDate.of(2026, 9, 24); // Thursday -> anchor Wed 2026-09-23, week Mon
                                                            // 2026-09-21..Sun 2026-09-27
        LocalDate boundary91 = LocalDate.of(2026, 9, 28); // exactly 91 days before 2026-12-28
        LocalDate boundary540 = LocalDate.of(2025, 7, 6); // exactly 540 days before 2026-12-28

        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStarsByUtcDay(10L, recentSince))
                .thenReturn(List.of(dayRow(midWeekFirst, 2L, 0L), dayRow(LocalDate.of(2026, 12, 28), 1L, 1L)));

        ProjectStarHistory midWeek = service.getPublicStarHistory(10L);
        assertThat(midWeek.grouping()).isEqualTo(StarHistoryGrouping.WEEK);
        assertThat(midWeek.points().get(0))
                .isEqualTo(new Point(LocalDate.of(2026, 9, 23), LocalDate.of(2026, 9, 23), 0L, 0L));
        assertThat(midWeek.points().get(1))
                .isEqualTo(new Point(LocalDate.of(2026, 9, 21), LocalDate.of(2026, 9, 27), 2L, 2L));
        // 2026-12-28 is Monday: final week clamps `to` to 2026-12-28.
        assertThat(midWeek.points().getLast())
                .isEqualTo(new Point(LocalDate.of(2026, 12, 28), LocalDate.of(2026, 12, 28), 1L, 3L));
        for (int i = 1; i < midWeek.points().size(); i++) {
            assertThat(midWeek.points().get(i).to()).isAfter(midWeek.points().get(i - 1).to());
        }

        when(repository.countActiveStarsByUtcDay(10L, recentSince))
                .thenReturn(List.of(dayRow(boundary91, 1L, 0L)));
        assertThat(service.getPublicStarHistory(10L).grouping()).isEqualTo(StarHistoryGrouping.WEEK);

        when(repository.countActiveStarsByUtcDay(10L, recentSince))
                .thenReturn(List.of(dayRow(boundary540, 1L, 0L)));
        assertThat(service.getPublicStarHistory(10L).grouping()).isEqualTo(StarHistoryGrouping.WEEK);
    }

    @Test
    void groupsByMonthBeyond540DaysWithMidMonthAnchorAndStrictlyIncreasingToDates() {
        Instant recentSince = FIXED_NOW.minus(Duration.ofDays(30));
        // 2025-07-05 is 541 days before 2026-12-28 (mid-month -> anchor 2025-07-04, month 2025-07-01..2025-07-31).
        LocalDate midMonthFirst = LocalDate.of(2025, 7, 5);
        when(repository.findPublicProjectById(10L)).thenReturn(Optional.of(alicePublic));
        when(repository.countActiveStarsByUtcDay(10L, recentSince))
                .thenReturn(List.of(dayRow(midMonthFirst, 5L, 0L), dayRow(LocalDate.of(2026, 12, 10), 2L, 2L)));

        ProjectStarHistory history = service.getPublicStarHistory(10L);

        assertThat(history.grouping()).isEqualTo(StarHistoryGrouping.MONTH);
        assertThat(history.recentStars()).isEqualTo(2L);
        assertThat(history.firstStarDate()).isEqualTo(midMonthFirst);
        assertThat(history.points().get(0))
                .isEqualTo(new Point(LocalDate.of(2025, 7, 4), LocalDate.of(2025, 7, 4), 0L, 0L));
        assertThat(history.points().get(1))
                .isEqualTo(new Point(LocalDate.of(2025, 7, 1), LocalDate.of(2025, 7, 31), 5L, 5L));
        assertThat(history.points().getLast())
                .isEqualTo(new Point(LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 28), 2L, 7L));
        for (int i = 1; i < history.points().size(); i++) {
            assertThat(history.points().get(i).to()).isAfter(history.points().get(i - 1).to());
        }
    }

    private record StubStarDayRow(LocalDate starDate, long starCount, long recentStarCount)
            implements ProjectStarDayRow {
        @Override
        public LocalDate getStarDate() {
            return starDate;
        }

        @Override
        public long getStarCount() {
            return starCount;
        }

        @Override
        public long getRecentStarCount() {
            return recentStarCount;
        }
    }

    private static ProjectStarDayRow dayRow(LocalDate date, long starCount, long recentStarCount) {
        return new StubStarDayRow(date, starCount, recentStarCount);
    }
}
