package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.FollowProfile;
import es.codeurjc.infracture.identity.application.UserFollowService;
import es.codeurjc.infracture.identity.application.UserFollowState;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.application.PublicProjectSort;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@TestPropertySource("classpath:admin-test.properties")
class UserFollowPersistenceIntegrationTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private UserService userService;

    @Autowired
    private UserFollowService followService;

    @Autowired
    private DeletionService deletionService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TransactionTemplate transactions;

    @MockitoBean
    private ObjectStorage storage;

    private User alice;
    private User bob;
    private User carol;
    private User dave;

    @BeforeEach
    void resetData() {
        jdbcTemplate.update("DELETE FROM user_follows");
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
    void handlesSimultaneousFollowRequestsIdempotentlyAndEnforcesSelfFollowConstraint() throws Exception {
        Instant originalTimestamp = Instant.parse("2026-11-05T08:30:00Z");
        transactions.executeWithoutResult(
                status -> userRepository.insertFollowIfAbsent(bob.getId(), alice.getId(), originalTimestamp));

        int threads = 6;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<UserFollowState>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    return followService.follow(bob.getId(), alice.getUsername());
                }));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            for (Future<UserFollowState> future : futures) {
                assertThat(future.get(10, TimeUnit.SECONDS)).isEqualTo(new UserFollowState(1L, true));
            }
        } finally {
            pool.shutdownNow();
        }

        Integer rows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_follows WHERE follower_id = ? AND followed_id = ?",
                Integer.class, bob.getId(), alice.getId());
        assertThat(rows).isEqualTo(1);
        Timestamp storedAt = jdbcTemplate.queryForObject(
                "SELECT created_at FROM user_follows WHERE follower_id = ? AND followed_id = ?",
                Timestamp.class, bob.getId(), alice.getId());
        assertThat(storedAt.toInstant().truncatedTo(ChronoUnit.SECONDS)).isEqualTo(originalTimestamp);

        assertThatThrownBy(() -> jdbcTemplate.update(
                "INSERT INTO user_follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)",
                alice.getId(), alice.getId(), Timestamp.from(originalTimestamp)))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void allowsMutualFollowWhileTargetRowHoldsWriteLockWithoutDeadlock() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch followFinished = new CountDownLatch(1);
        try {
            Future<?> holder = pool.submit(() -> transactions.executeWithoutResult(status -> {
                userService.requireActiveLockedUser(alice.getId());
                locked.countDown();
                try {
                    assertThat(followFinished.await(5, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException exception) {
                    Thread.currentThread().interrupt();
                }
            }));

            assertThat(locked.await(5, TimeUnit.SECONDS)).isTrue();
            UserFollowState state = pool.submit(() -> {
                UserFollowState result = followService.follow(bob.getId(), alice.getUsername());
                followFinished.countDown();
                return result;
            }).get(5, TimeUnit.SECONDS);

            holder.get(5, TimeUnit.SECONDS);
            assertThat(state).isEqualTo(new UserFollowState(1L, true));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void rejectsFollowWhenActorDeactivationCommitsConcurrently() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch deactivatedLocked = new CountDownLatch(1);
        CountDownLatch releaseDeactivation = new CountDownLatch(1);
        try {
            Future<?> deactivation = pool.submit(() -> transactions.executeWithoutResult(status -> {
                userService.deactivateAccount(bob.getId());
                deactivatedLocked.countDown();
                try {
                    assertThat(releaseDeactivation.await(5, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException exception) {
                    Thread.currentThread().interrupt();
                }
            }));

            assertThat(deactivatedLocked.await(5, TimeUnit.SECONDS)).isTrue();
            Future<UserFollowState> followAttempt = pool.submit(() -> followService.follow(bob.getId(), "alice"));
            Thread.sleep(150);
            releaseDeactivation.countDown();
            deactivation.get(5, TimeUnit.SECONDS);

            assertThatThrownBy(() -> followAttempt.get(5, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(InsufficientAuthenticationException.class);
        } finally {
            pool.shutdownNow();
        }

        Integer rows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_follows WHERE follower_id = ? AND followed_id = ?",
                Integer.class, bob.getId(), alice.getId());
        assertThat(rows).isZero();
    }

    @Test
    void excludesDeactivatedAccountsFromCountsListsAndRestoresOnReactivation() {
        userService.updateProfile(alice.getId(), null, null, null, true);
        Instant t1 = Instant.parse("2026-11-01T10:00:00Z");
        Instant t2 = Instant.parse("2026-11-02T10:00:00Z");
        transactions.executeWithoutResult(status -> {
            userRepository.insertFollowIfAbsent(bob.getId(), alice.getId(), t1);
            userRepository.insertFollowIfAbsent(carol.getId(), alice.getId(), t2);
            userRepository.insertFollowIfAbsent(alice.getId(), dave.getId(), t1);
            userRepository.insertFollowIfAbsent(dave.getId(), carol.getId(), t1);
        });

        assertThat(followService.getCounts(alice.getId()).followersCount()).isEqualTo(2L);
        assertThat(followService.getCounts(alice.getId()).followingCount()).isEqualTo(1L);

        // Third viewer (dave) follows carol only, not bob.
        Page<FollowProfile> forDave = followService.getFollowers("alice", dave.getId(), PageRequest.of(0, 10));
        assertThat(forDave.getContent()).extracting(FollowProfile::username, FollowProfile::following)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("carol", true),
                        org.assertj.core.groups.Tuple.tuple("bob", false));

        userService.deactivateAccount(carol.getId());
        assertThat(followService.getCounts(alice.getId()).followersCount()).isEqualTo(1L);
        Page<FollowProfile> whileInactive = followService.getFollowers("alice", dave.getId(), PageRequest.of(0, 10));
        assertThat(whileInactive.getTotalElements()).isEqualTo(1L);
        assertThat(whileInactive.getContent()).extracting(FollowProfile::username).containsExactly("bob");

        userService.reactivateAccount(carol.getId());
        assertThat(followService.getCounts(alice.getId()).followersCount()).isEqualTo(2L);
        Page<FollowProfile> restored = followService.getFollowers("alice", dave.getId(), PageRequest.of(0, 10));
        assertThat(restored.getContent()).extracting(FollowProfile::username).containsExactly("carol", "bob");
    }

    @Test
    void filtersDiscoverByFollowedActiveAuthorsCombinedWithSortingSearchBlocksAndPagination() {
        // Bob follows Alice and Carol (one-way), NOT Dave.
        followService.follow(bob.getId(), alice.getUsername());
        followService.follow(bob.getId(), carol.getUsername());

        Project a1 = createPublicDrawnProject(alice, "Alpha cache", Instant.parse("2026-11-01T10:00:00Z"), "redis");
        Project a2 = createPublicDrawnProject(alice, "Gamma queue", Instant.parse("2026-11-03T10:00:00Z"), "redis");
        Project c1 = createPublicDrawnProject(carol, "Beta cache", Instant.parse("2026-11-02T10:00:00Z"), "redis");
        createPublicDrawnProject(dave, "Delta cache", Instant.parse("2026-11-04T10:00:00Z"), "redis");
        // Empty public project by followed author stays hidden unless matched by q.
        Project emptyByAlice = transactions.execute(status -> {
            Project project = new Project(alice, "Empty blueprint", "Nothing drawn yet");
            project.publish(Instant.parse("2026-11-05T10:00:00Z"));
            return projectRepository.saveAndFlush(project);
        });

        Page<PublicProjectRow> page0 = projectRepository.searchPublicProjects(
                "", "", "REDIS", bob.getId(), PublicProjectSort.RECENT.name(), PageRequest.of(0, 2));
        Page<PublicProjectRow> page1 = projectRepository.searchPublicProjects(
                "", "", "REDIS", bob.getId(), PublicProjectSort.RECENT.name(), PageRequest.of(1, 2));

        assertThat(page0.getTotalElements()).isEqualTo(3L);
        assertThat(page0.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(a2.getId(), c1.getId());
        assertThat(page1.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(a1.getId());

        // Direction is not reversed: Alice follows nobody, so her following filter is empty.
        Page<PublicProjectRow> aliceFollowing = projectRepository.searchPublicProjects(
                "", "", "", alice.getId(), PublicProjectSort.RECENT.name(), PageRequest.of(0, 10));
        assertThat(aliceFollowing.getTotalElements()).isZero();
        assertThat(aliceFollowing.getContent()).isEmpty();

        // Text search matches empty public project by followed author while excluding unfollowed Dave.
        Page<PublicProjectRow> searched = projectRepository.searchPublicProjects(
                "", "%blueprint%", "", bob.getId(), PublicProjectSort.NAME.name(), PageRequest.of(0, 10));
        assertThat(searched.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(emptyByAlice.getId());

        // Deactivating Carol hides her project immediately; reactivating brings it back.
        userService.deactivateAccount(carol.getId());
        Page<PublicProjectRow> whileCarolInactive = projectRepository.searchPublicProjects(
                "", "%cache%", "REDIS", bob.getId(), PublicProjectSort.NAME.name(), PageRequest.of(0, 10));
        assertThat(whileCarolInactive.getTotalElements()).isEqualTo(1L);
        assertThat(whileCarolInactive.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(a1.getId());

        userService.reactivateAccount(carol.getId());
        Page<PublicProjectRow> afterCarolReactivated = projectRepository.searchPublicProjects(
                "", "%cache%", "REDIS", bob.getId(), PublicProjectSort.NAME.name(), PageRequest.of(0, 10));
        assertThat(afterCarolReactivated.getTotalElements()).isEqualTo(2L);
        assertThat(afterCarolReactivated.getContent()).extracting(PublicProjectRow::getProjectId)
                .containsExactly(a1.getId(), c1.getId());
    }

    @Test
    void cascadesFollowsInBothDirectionsThroughRealAccountDeletion() {
        followService.follow(bob.getId(), alice.getUsername());
        followService.follow(alice.getId(), carol.getUsername());
        followService.follow(dave.getId(), carol.getUsername());

        accountDeletionService.requestAccountDeletion(alice.getId());
        // While pending deletion, Alice is already inactive so counts drop immediately.
        assertThat(followService.getCounts(bob.getId()).followingCount()).isZero();
        assertThat(followService.getCounts(carol.getId()).followersCount()).isEqualTo(1L);

        deletionService.completePending();
        accountDeletionService.completePending();

        Integer remainingForAlice = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_follows WHERE follower_id = ? OR followed_id = ?",
                Integer.class, alice.getId(), alice.getId());
        assertThat(remainingForAlice).isZero();
        Integer remainingUnrelated = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_follows WHERE follower_id = ? AND followed_id = ?",
                Integer.class, dave.getId(), carol.getId());
        assertThat(remainingUnrelated).isEqualTo(1);
    }

    private User createUser(String username) {
        User user = new User(username, "encoded-hash", username + "@example.com",
                username.substring(0, 1).toUpperCase() + username.substring(1), UserRole.USER);
        user.markEmailVerified(Instant.parse("2026-11-01T00:00:00Z"));
        return userRepository.saveAndFlush(user);
    }

    private Project createPublicDrawnProject(User owner, String name, Instant publishedAt, String templateKey) {
        return transactions.execute(status -> {
            Project project = new Project(owner, name, "Public architecture");
            project.publish(publishedAt);
            project = projectRepository.saveAndFlush(project);
            Scenario scenario = new Scenario(project, "Main", null);
            scenario = scenarioRepository.saveAndFlush(scenario);
            ComponentTemplate template = new ComponentTemplate(templateKey, "Redis", ComponentType.REDIS, true,
                    new ComponentConfiguration("DEFAULT", Map.of()));
            scenario.replaceGraph(1, List.of(new ComponentDraft(UUID.randomUUID(), templateKey, "Cache", 120, 120,
                    new ComponentConfiguration("DEFAULT", Map.of()))), List.of(), null,
                    Map.of(templateKey, template));
            scenarioRepository.saveAndFlush(scenario);
            project.selectCoverScenario(scenario.getId());
            return projectRepository.saveAndFlush(project);
        });
    }
}
