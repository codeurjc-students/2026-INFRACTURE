package es.codeurjc.infracture.project.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.application.ProjectStarService;
import es.codeurjc.infracture.project.application.ProjectStarState;
import es.codeurjc.infracture.project.application.PublicProjectSort;
import es.codeurjc.infracture.project.application.StarredProjectSort;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectStarHistory;
import es.codeurjc.infracture.project.domain.PublicProject;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.StarHistoryGrouping;
import es.codeurjc.infracture.project.persistence.ProjectRepository.ProjectStarDayRow;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@TestPropertySource("classpath:admin-test.properties")
class ProjectStarPersistenceIntegrationTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ProjectStarService starService;

    @Autowired
    private DeletionService deletionService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TransactionTemplate transactions;

    @Autowired
    private Clock clock;

    @MockitoBean
    private ObjectStorage storage;

    private User alice;
    private User bob;
    private User carol;
    private User dave;

    @BeforeEach
    void resetData() {
        jdbcTemplate.update("DELETE FROM project_stars");
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
        jdbcTemplate.update("DELETE FROM users WHERE role <> 'ADMIN'");
        alice = createUser("alice");
        bob = createUser("bob");
        carol = createUser("carol");
        dave = createUser("dave");
    }

    @Test
    void handlesSimultaneousStarRequestsWithoutErrorAndPreservesOriginalTimestamp() throws Exception {
        Project project = createPublicDrawnProject(alice, "Concurrent lab", Instant.parse("2026-11-01T10:00:00Z"),
                "redis");
        Instant originalTimestamp = Instant.parse("2026-11-05T08:30:00Z");
        transactions.executeWithoutResult(
                status -> projectRepository.insertStarIfAbsent(bob.getId(), project.getId(), originalTimestamp));

        int threads = 6;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<ProjectStarState>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    return starService.star(carol.getId(), project.getId());
                }));
            }
            ready.await();
            go.countDown();
            for (Future<ProjectStarState> future : futures) {
                ProjectStarState result = future.get();
                assertThat(result.starred()).isTrue();
                assertThat(result.starCount()).isEqualTo(2L);
            }
        } finally {
            pool.shutdownNow();
        }

        // Repeating Bob's star preserves his original timestamp and keeps exactly one row per pair.
        ProjectStarState repeatBob = starService.star(bob.getId(), project.getId());
        assertThat(repeatBob).isEqualTo(new ProjectStarState(2L, true));

        Integer carolRows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM project_stars WHERE user_id = ? AND project_id = ?",
                Integer.class, carol.getId(), project.getId());
        Timestamp bobCreatedAt = jdbcTemplate.queryForObject(
                "SELECT created_at FROM project_stars WHERE user_id = ? AND project_id = ?",
                Timestamp.class, bob.getId(), project.getId());
        assertThat(carolRows).isEqualTo(1);
        assertThat(bobCreatedAt.toInstant().truncatedTo(ChronoUnit.SECONDS)).isEqualTo(originalTimestamp);
    }

    @Test
    void sortsPublicProjectsByActiveStarsWithStableTieBreakingAcrossPagesAndReactivation() {
        Instant t1 = Instant.parse("2026-11-01T10:00:00Z");
        Instant t2 = Instant.parse("2026-11-02T10:00:00Z");
        Instant t3 = Instant.parse("2026-11-03T10:00:00Z");

        // Older id (p1) is published LATER than newer id (p2), and p3/p4 share both count and published_at.
        Project p1 = createPublicDrawnProject(alice, "Older id later publish", t3, "redis");
        Project p2 = createPublicDrawnProject(alice, "Newer id earlier publish", t2, "redis");
        Project p3 = createPublicDrawnProject(alice, "Tie id low", t1, "redis");
        Project p4 = createPublicDrawnProject(alice, "Tie id high", t1, "redis");
        Project p5 = createPublicDrawnProject(alice, "Most total stars", t1, "redis");

        // p5 gets 3 stars (bob, carol, dave), p1 gets 2 active stars (bob, carol), p2 gets 2 (bob, carol).
        // p3 & p4 get 1 star each (bob).
        starService.star(bob.getId(), p5.getId());
        starService.star(carol.getId(), p5.getId());
        starService.star(dave.getId(), p5.getId());
        starService.star(bob.getId(), p1.getId());
        starService.star(carol.getId(), p1.getId());
        starService.star(bob.getId(), p2.getId());
        starService.star(carol.getId(), p2.getId());
        starService.star(bob.getId(), p3.getId());
        starService.star(bob.getId(), p4.getId());

        // Stable order across pages: p5 (3), p1 (2, t3 > t2 even though id is smaller), p2 (2, t2), p4 (1, id > p3), p3
        // (1).
        Page<PublicProjectRow> page0 = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.STARS.name(), PageRequest.of(0, 2));
        Page<PublicProjectRow> page1 = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.STARS.name(), PageRequest.of(1, 2));
        Page<PublicProjectRow> page2 = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.STARS.name(), PageRequest.of(2, 2));

        assertThat(page0.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(p5.getId(), p1.getId());
        assertThat(page1.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(p2.getId(), p4.getId());
        assertThat(page2.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(p3.getId());

        // Deactivating carol and dave drops p5 to 1 active star (3 total), p1/p2 to 1 active star, while p1 still beats
        // p5 on published_at.
        // Give p2 an extra star from a new active account so p2 (2 active) beats p5 (3 total, 1 active).
        User erin = createUser("erin");
        starService.star(erin.getId(), p2.getId());
        jdbcTemplate.update("UPDATE users SET active = false WHERE id IN (?, ?)", carol.getId(), dave.getId());

        Page<PublicProjectRow> whileDeactivated = projectRepository.searchPublicProjects(
                "", "", "", 0L, PublicProjectSort.STARS.name(), PageRequest.of(0, 5));
        assertThat(whileDeactivated.getContent().get(0).getProjectId()).isEqualTo(p2.getId());
        assertThat(projectRepository.countActiveStars(p5.getId())).isEqualTo(1L);
        assertThat(projectRepository.countActiveStars(p2.getId())).isEqualTo(2L);

        // Frank's star makes p5 lead on active count after reactivation, not on the publication-date tie-break.
        User frank = createUser("frank");
        starService.star(frank.getId(), p5.getId());
        jdbcTemplate.update("UPDATE users SET active = true WHERE id IN (?, ?)", carol.getId(), dave.getId());

        Page<PublicProjectRow> afterReactivation = projectRepository.searchPublicProjects(
                "", "", "", 0L, PublicProjectSort.STARS.name(), PageRequest.of(0, 5));
        assertThat(afterReactivation.getContent().get(0).getProjectId()).isEqualTo(p5.getId());
        assertThat(projectRepository.countActiveStars(p5.getId())).isEqualTo(4L);
    }

    @Test
    void keepsStarsHiddenWhileUnpublishedAndRestoresOriginalTimestampOnRepublish() {
        Project project = createPublicDrawnProject(alice, "Toggle lab", Instant.parse("2026-11-01T10:00:00Z"),
                "redis");
        Instant starredAt = Instant.parse("2026-11-04T09:00:00Z");
        transactions.executeWithoutResult(
                status -> projectRepository.insertStarIfAbsent(bob.getId(), project.getId(), starredAt));

        transactions.executeWithoutResult(status -> {
            Project managed = projectRepository.findById(project.getId()).orElseThrow();
            managed.makePrivate();
        });

        assertThat(starService.starCount(projectRepository.findById(project.getId()).orElseThrow())).isZero();
        Page<PublicProject> hiddenStarred = starService.getStarredProjects(
                bob.getId(), "", StarredProjectSort.STARRED, PageRequest.of(0, 10));
        assertThat(hiddenStarred.getTotalElements()).isZero();
        assertThat(hiddenStarred.getContent()).isEmpty();

        transactions.executeWithoutResult(status -> {
            Project managed = projectRepository.findById(project.getId()).orElseThrow();
            managed.publish(Instant.parse("2026-11-10T10:00:00Z"));
        });

        assertThat(starService.starCount(projectRepository.findById(project.getId()).orElseThrow())).isEqualTo(1L);
        Page<PublicProject> restoredStarred = starService.getStarredProjects(
                bob.getId(), "", StarredProjectSort.STARRED, PageRequest.of(0, 10));
        assertThat(restoredStarred.getTotalElements()).isEqualTo(1L);
        assertThat(restoredStarred.getContent()).extracting(item -> item.project().getId())
                .containsExactly(project.getId());

        // Deactivating the project owner hides the project from starred totalElements and content until reactivated.
        jdbcTemplate.update("UPDATE users SET active = false WHERE id = ?", alice.getId());
        Page<PublicProject> inactiveOwnerStarred = starService.getStarredProjects(
                bob.getId(), "", StarredProjectSort.STARRED, PageRequest.of(0, 10));
        assertThat(inactiveOwnerStarred.getTotalElements()).isZero();
        assertThat(inactiveOwnerStarred.getContent()).isEmpty();

        jdbcTemplate.update("UPDATE users SET active = true WHERE id = ?", alice.getId());
        Page<PublicProject> reactivatedOwnerStarred = starService.getStarredProjects(
                bob.getId(), "", StarredProjectSort.STARRED, PageRequest.of(0, 10));
        assertThat(reactivatedOwnerStarred.getTotalElements()).isEqualTo(1L);
        assertThat(reactivatedOwnerStarred.getContent()).extracting(item -> item.project().getId())
                .containsExactly(project.getId());
        Timestamp restoredAt = jdbcTemplate.queryForObject(
                "SELECT created_at FROM project_stars WHERE user_id = ? AND project_id = ?",
                Timestamp.class, bob.getId(), project.getId());
        assertThat(restoredAt.toInstant().truncatedTo(ChronoUnit.SECONDS)).isEqualTo(starredAt);
    }

    @Test
    void showsEmptyPublicStarredProjectInStarredListWhileHidingItFromGeneralDiscover() {
        Project emptyPublic = transactions.execute(status -> {
            Project project = new Project(alice, "Empty public lab", "No blocks yet");
            project.publish(Instant.parse("2026-11-01T10:00:00Z"));
            return projectRepository.saveAndFlush(project);
        });
        starService.star(bob.getId(), emptyPublic.getId());

        Page<PublicProjectRow> discover = projectRepository.searchPublicProjects(
                "", "", "", 0L, PublicProjectSort.STARS.name(), PageRequest.of(0, 10));
        Page<PublicProject> starred = starService.getStarredProjects(
                bob.getId(), "", StarredProjectSort.STARRED, PageRequest.of(0, 10));

        assertThat(discover.getContent()).isEmpty();
        assertThat(starred.getContent()).extracting(item -> item.project().getId())
                .containsExactly(emptyPublic.getId());
    }

    @Test
    void cascadesPhysicalDeletionOfProjectAndAccountThroughRealTwoStepCleanup() {
        Project aliceProject = createPublicDrawnProject(alice, "Alice lab", Instant.parse("2026-11-01T10:00:00Z"),
                "redis");
        Project carolProject = createPublicDrawnProject(carol, "Carol lab", Instant.parse("2026-11-02T10:00:00Z"),
                "redis");
        starService.star(bob.getId(), aliceProject.getId());
        starService.star(bob.getId(), carolProject.getId());
        starService.star(dave.getId(), carolProject.getId());

        // Delete Alice's project via real two-step pipeline and verify both project row and star rows vanish.
        deletionService.requestProjectDeletion(alice.getId(), aliceProject.getId());
        deletionService.completePending();

        assertThat(projectRepository.findById(aliceProject.getId())).isEmpty();
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM project_stars WHERE project_id = ?",
                Integer.class, aliceProject.getId())).isZero();

        // Delete Bob's account via real two-step pipeline and verify both user row and Bob's stars vanish.
        accountDeletionService.requestAccountDeletion(bob.getId());
        deletionService.completePending();
        accountDeletionService.completePending();

        assertThat(userRepository.findById(bob.getId())).isEmpty();
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM project_stars WHERE user_id = ?",
                Integer.class, bob.getId())).isZero();
        assertThat(projectRepository.countActiveStars(carolProject.getId())).isEqualTo(1L);
    }

    @Test
    void bucketsStarHistoryInUtcRegardlessOfSessionTimezoneAndRespectsExact30DayWindow() {
        Project project = createPublicDrawnProject(alice, "UTC lab", Instant.parse("2026-10-01T10:00:00Z"), "redis");
        Instant now = Instant.parse("2026-12-28T12:00:00Z");
        Instant recentSince = now.minus(Duration.ofDays(30)); // 2026-11-28T12:00:00Z

        transactions.executeWithoutResult(status -> {
            // Two timestamps flanking UTC midnight (both fall on 2026-12-27 in America/New_York).
            projectRepository.insertStarIfAbsent(bob.getId(), project.getId(), Instant.parse("2026-12-27T23:59:59Z"));
            projectRepository.insertStarIfAbsent(carol.getId(), project.getId(), Instant.parse("2026-12-28T00:00:01Z"));
            // Exact 30-day boundary vs 1 second outside the window.
            projectRepository.insertStarIfAbsent(dave.getId(), project.getId(), recentSince);
            User erin = createUser("erin");
            projectRepository.insertStarIfAbsent(erin.getId(), project.getId(), recentSince.minusSeconds(1));
        });

        List<ProjectStarDayRow> rows = transactions.execute(status -> {
            jdbcTemplate.execute("SET LOCAL TIME ZONE 'America/New_York'");
            return projectRepository.countActiveStarsByUtcDay(project.getId(), recentSince);
        });

        assertThat(rows).hasSize(3);
        assertThat(rows).extracting(ProjectStarDayRow::getStarDate).containsExactly(
                LocalDate.of(2026, 11, 28),
                LocalDate.of(2026, 12, 27),
                LocalDate.of(2026, 12, 28));
        assertThat(rows).extracting(ProjectStarDayRow::getStarCount).containsExactly(2L, 1L, 1L);
        // Only dave (>= recentSince), bob, and carol are within the 30-day window; erin (recentSince - 1s) is excluded.
        assertThat(rows).extracting(ProjectStarDayRow::getRecentStarCount).containsExactly(1L, 1L, 1L);
    }

    @Test
    void sortsTrendingBy30DayActiveStarsWithFullTieBreakingAndZeroRecentProjectsAtBottom() {
        Instant now = Instant.parse("2026-12-28T12:00:00Z");
        Instant recentSince = now.minus(Duration.ofDays(30));
        Instant old = recentSince.minusSeconds(60);
        Instant recent = now.minus(Duration.ofDays(2));

        Instant tEarly = Instant.parse("2026-10-01T10:00:00Z");
        Instant tLate = Instant.parse("2026-10-10T10:00:00Z");

        User erin = createUser("erin");
        User frank = createUser("frank");
        User grace = createUser("grace");

        // Lower ID published LATER than higher ID to prove published_at beats id.
        Project zeroOneStarLaterPub = createPublicDrawnProject(alice, "Zero 1t late pub", tLate, "redis");
        Project zeroOneStarEarlierPub = createPublicDrawnProject(alice, "Zero 1t early pub", tEarly, "redis");
        Project zeroNoStarsLowId = createPublicDrawnProject(alice, "Zero 0t low id", tEarly, "redis");
        Project zeroNoStarsHighId = createPublicDrawnProject(alice, "Zero 0t high id", tEarly, "redis");
        Project oldThreeStars = createPublicDrawnProject(alice, "Old 3 stars", tLate, "redis");
        Project oneRecentOneTotal = createPublicDrawnProject(alice, "1 recent 1 total", tEarly, "redis");
        Project oneRecentThreeTotal = createPublicDrawnProject(alice, "1 recent 3 total", tEarly, "redis");
        Project twoRecentTwoTotal = createPublicDrawnProject(alice, "2 recent 2 total", tEarly, "redis");

        transactions.executeWithoutResult(status -> {
            // oldThreeStars: 3 old stars (0 recent) -> must lose to 1-recent projects, beat 1-total zero-recent.
            projectRepository.insertStarIfAbsent(bob.getId(), oldThreeStars.getId(), old);
            projectRepository.insertStarIfAbsent(carol.getId(), oldThreeStars.getId(), old);
            projectRepository.insertStarIfAbsent(dave.getId(), oldThreeStars.getId(), old);

            // zeroOneStarLaterPub & zeroOneStarEarlierPub: 1 old star each (0 recent).
            projectRepository.insertStarIfAbsent(bob.getId(), zeroOneStarLaterPub.getId(), old);
            projectRepository.insertStarIfAbsent(bob.getId(), zeroOneStarEarlierPub.getId(), old);

            // oneRecentOneTotal: 1 recent star at exact boundary.
            projectRepository.insertStarIfAbsent(bob.getId(), oneRecentOneTotal.getId(), recentSince);

            // oneRecentThreeTotal: 1 recent + 2 old stars -> beats oneRecentOneTotal via total_stars DESC.
            projectRepository.insertStarIfAbsent(bob.getId(), oneRecentThreeTotal.getId(), recent);
            projectRepository.insertStarIfAbsent(carol.getId(), oneRecentThreeTotal.getId(), old);
            projectRepository.insertStarIfAbsent(dave.getId(), oneRecentThreeTotal.getId(), old);

            // twoRecentTwoTotal: 2 recent stars -> beats all.
            projectRepository.insertStarIfAbsent(erin.getId(), twoRecentTwoTotal.getId(), recent);
            projectRepository.insertStarIfAbsent(frank.getId(), twoRecentTwoTotal.getId(), recent);
            // Extra inactive starrer on oneRecentOneTotal must not boost its trending rank.
            projectRepository.insertStarIfAbsent(grace.getId(), oneRecentOneTotal.getId(), recent);
        });
        jdbcTemplate.update("UPDATE users SET active = false WHERE id = ?", grace.getId());

        Page<PublicProjectRow> page0 = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.TRENDING.name(), recentSince, PageRequest.of(0, 3));
        Page<PublicProjectRow> page1 = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.TRENDING.name(), recentSince, PageRequest.of(1, 3));
        Page<PublicProjectRow> page2 = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.TRENDING.name(), recentSince, PageRequest.of(2, 3));

        assertThat(page0.getContent()).extracting(PublicProjectRow::getProjectId).containsExactly(
                twoRecentTwoTotal.getId(),
                oneRecentThreeTotal.getId(),
                oneRecentOneTotal.getId());
        assertThat(page1.getContent()).extracting(PublicProjectRow::getProjectId).containsExactly(
                oldThreeStars.getId(),
                zeroOneStarLaterPub.getId(),
                zeroOneStarEarlierPub.getId());
        assertThat(page2.getContent()).extracting(PublicProjectRow::getProjectId).containsExactly(
                zeroNoStarsHighId.getId(),
                zeroNoStarsLowId.getId());

        // Reactivating grace lifts oneRecentOneTotal to 2 recent stars (and 2 total), moving ahead of
        // oneRecentThreeTotal (1 recent) while tying twoRecentTwoTotal on recent & total stars (broken by id DESC).
        jdbcTemplate.update("UPDATE users SET active = true WHERE id = ?", grace.getId());
        Page<PublicProjectRow> afterReactivation = projectRepository.searchPublicProjects(
                "", "", "REDIS", 0L, PublicProjectSort.TRENDING.name(), recentSince, PageRequest.of(0, 3));
        assertThat(afterReactivation.getContent()).extracting(PublicProjectRow::getProjectId).containsExactly(
                twoRecentTwoTotal.getId(),
                oneRecentOneTotal.getId(),
                oneRecentThreeTotal.getId());
    }

    @Test
    void aggregatesManyStarsInSingleMonthlySeriesAndReflectsStarRemovalInThePast() {
        Project project = createPublicDrawnProject(alice, "Popular lab", Instant.parse("2025-01-01T00:00:00Z"),
                "redis");
        Instant now = clock.instant();
        Instant oldAnchor = now.minus(Duration.ofDays(600));
        int totalUsers = 300;
        List<Long> starrerIds = new ArrayList<>(totalUsers);
        transactions.executeWithoutResult(status -> {
            for (int i = 0; i < totalUsers; i++) {
                User starrer = new User("bulk_" + i, "hash", "bulk_" + i + "@example.com", "Bulk User", UserRole.USER);
                userRepository.save(starrer);
                starrerIds.add(starrer.getId());
            }
            userRepository.flush();
            // Spread 300 stars across 600 days (every 2 days): 15 stars fall strictly within the last 30 days.
            for (int i = 0; i < totalUsers; i++) {
                Instant ts = oldAnchor.plus(Duration.ofDays(i * 2L)).plusSeconds(60);
                if (ts.isAfter(now)) {
                    ts = now.minusSeconds(60);
                }
                projectRepository.insertStarIfAbsent(starrerIds.get(i), project.getId(), ts);
            }
        });

        ProjectStarHistory history = starService.getPublicStarHistory(project.getId());

        assertThat(history.grouping()).isEqualTo(StarHistoryGrouping.MONTH);
        assertThat(history.firstStarDate()).isEqualTo(LocalDate.ofInstant(oldAnchor.plusSeconds(60), ZoneOffset.UTC));
        assertThat(history.points()).isNotEmpty();
        assertThat(history.points().getLast().total()).isEqualTo(300L);
        assertThat(history.points().size()).isLessThanOrEqualTo(25);

        // Removing the oldest star advances firstStarDate and drops the final cumulative total across the past.
        starService.unstar(starrerIds.getFirst(), project.getId());
        ProjectStarHistory afterRemoval = starService.getPublicStarHistory(project.getId());
        assertThat(afterRemoval.firstStarDate()).isEqualTo(history.firstStarDate().plusDays(2));
        assertThat(afterRemoval.points().getLast().total()).isEqualTo(299L);
    }

    private User createUser(String username) {
        return userRepository.saveAndFlush(
                new User(username, "hash", username + "@example.com", username, UserRole.USER));
    }

    private Project createPublicDrawnProject(User owner, String name, Instant publishedAt, String templateKey) {
        return transactions.execute(status -> {
            Project project = new Project(owner, name, "Description for " + name);
            project.publish(publishedAt);
            project = projectRepository.saveAndFlush(project);
            Scenario scenario = new Scenario(project, "Main", null);
            scenario = scenarioRepository.saveAndFlush(scenario);
            ComponentTemplate template = new ComponentTemplate(templateKey, "Redis", ComponentType.REDIS, true,
                    new ComponentConfiguration("DEFAULT", Map.of()));
            scenario.replaceGraph(1, List.of(new ComponentDraft(
                    UUID.randomUUID(), templateKey, "Node 1", 0, 0,
                    new ComponentConfiguration("DEFAULT", Map.of()))), List.of(), null,
                    Map.of(templateKey, template));
            scenarioRepository.saveAndFlush(scenario);
            project.selectCoverScenario(scenario.getId());
            return projectRepository.saveAndFlush(project);
        });
    }
}
