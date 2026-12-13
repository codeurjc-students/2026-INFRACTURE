package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.identity.application.AdminUserSort;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceException;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class AdminAccountPersistenceIntegrationTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private UserRepository repository;

    @Autowired
    private ProjectRepository projectRepository;

    @Test
    void filtersOrdersAndPaginatesAccountsInDatabase() {
        User admin = new User("boss_admin", "hash", "Boss@Example.com", "Zara Admin", UserRole.ADMIN);
        User inactive = new User("inactive_bob", "hash", "Bob.Inactive@Example.com", "Bob Dormant", UserRole.USER);
        inactive.setActive(false);
        User underscored = new User("under_score", "hash", "Percent@Example.com", "ana score", UserRole.USER);
        User decoy = new User("underxscore", "hash", "Decoy@Example.com", "Decoy User", UserRole.USER);
        entityManager.persist(admin);
        entityManager.persist(inactive);
        entityManager.persist(underscored);
        entityManager.persist(decoy);
        for (int i = 1; i <= 10; i++) {
            String suffix = String.format("%02d", i);
            char letter = (char) ('C' + i);
            entityManager.persist(new User("user_" + suffix, "hash", "user" + suffix + "@example.com",
                    "Member " + letter, UserRole.USER));
        }
        entityManager.flush();
        entityManager.clear();

        // All filters null / empty sentinel.
        Page<User> firstPage = repository.searchAccounts(null, null, "",
                PageRequest.of(0, 10, AdminUserSort.RECENT.toSort()));
        Page<User> secondPage = repository.searchAccounts(null, null, "",
                PageRequest.of(1, 10, AdminUserSort.RECENT.toSort()));
        assertThat(firstPage.getTotalElements()).isEqualTo(14);
        assertThat(firstPage.getContent()).hasSize(10);
        assertThat(secondPage.getContent()).hasSize(4);
        assertThat(firstPage.getContent()).extracting(User::getId)
                .doesNotContainAnyElementsOf(secondPage.getContent().stream().map(User::getId).toList());

        // Role filter alone.
        Page<User> adminsOnly = repository.searchAccounts(UserRole.ADMIN, null, "",
                PageRequest.of(0, 10, AdminUserSort.RECENT.toSort()));
        assertThat(adminsOnly.getContent()).extracting(User::getUsername).containsExactly("boss_admin");

        // Active filter alone.
        Page<User> inactiveOnly = repository.searchAccounts(null, false, "",
                PageRequest.of(0, 10, AdminUserSort.RECENT.toSort()));
        assertThat(inactiveOnly.getContent()).extracting(User::getUsername).containsExactly("inactive_bob");

        // Case-insensitive search across email, displayName, and escaped underscore wildcard in username.
        Page<User> byEmail = repository.searchAccounts(null, null, "%percent@example%",
                PageRequest.of(0, 10, AdminUserSort.RECENT.toSort()));
        assertThat(byEmail.getContent()).extracting(User::getUsername).containsExactly("under_score");

        Page<User> byEscapedUnderscore = repository.searchAccounts(null, null, "%under\\_score%",
                PageRequest.of(0, 10, AdminUserSort.RECENT.toSort()));
        assertThat(byEscapedUnderscore.getContent()).extracting(User::getUsername).containsExactly("under_score");

        // Name sort orders alphabetically ignoring case.
        Page<User> byName = repository.searchAccounts(null, null, "",
                PageRequest.of(0, 5, AdminUserSort.NAME.toSort()));
        assertThat(byName.getContent().getFirst().getDisplayName()).isEqualTo("ana score");
        assertThat(byName.getContent().get(1).getDisplayName()).isEqualTo("Bob Dormant");

        // Username sort orders alphabetically ignoring case.
        Page<User> byUsername = repository.searchAccounts(null, null, "",
                PageRequest.of(0, 3, AdminUserSort.USERNAME.toSort()));
        assertThat(byUsername.getContent()).extracting(User::getUsername)
                .containsExactly("boss_admin", "inactive_bob", "under_score");
    }

    @Test
    void limitedUpdateAndAvatarRemovalPreserveOtherFieldsAndAccounts() {
        User alice = new User("alice", "encoded-alice", "alice@example.com", "Alice", UserRole.USER);
        alice.setAvatarKey("avatars/1/a.png");
        User bob = new User("bob", "encoded-bob", "bob@example.com", "Bob", UserRole.USER);
        bob.setAvatarKey("avatars/2/b.png");
        entityManager.persist(alice);
        entityManager.persist(bob);
        entityManager.flush();
        entityManager.clear();

        User locked = repository.findWithLockById(alice.getId()).orElseThrow();
        locked.setDisplayName("Alice Renamed");
        locked.setAvatarKey(null);
        repository.saveAndFlush(locked);
        entityManager.clear();

        User reloadedAlice = repository.findById(alice.getId()).orElseThrow();
        assertThat(reloadedAlice.getDisplayName()).isEqualTo("Alice Renamed");
        assertThat(reloadedAlice.getAvatarKey()).isNull();
        assertThat(reloadedAlice.getUsername()).isEqualTo("alice");
        assertThat(reloadedAlice.getEmail()).isEqualTo("alice@example.com");
        assertThat(reloadedAlice.getEncodedPassword()).isEqualTo("encoded-alice");
        assertThat(reloadedAlice.getRole()).isEqualTo(UserRole.USER);
        assertThat(reloadedAlice.isActive()).isTrue();
        assertThat(reloadedAlice.getTokenVersion()).isZero();

        User reloadedBob = repository.findById(bob.getId()).orElseThrow();
        assertThat(reloadedBob.getDisplayName()).isEqualTo("Bob");
        assertThat(reloadedBob.getAvatarKey()).isEqualTo("avatars/2/b.png");
    }

    @Test
    void persistsDeactivationTokenRevocationAndReactivationWithoutTokenRevival() {
        User alice = new User("alice_deact", "encoded-alice", "alice.deact@example.com", "Alice", UserRole.USER);
        entityManager.persist(alice);
        entityManager.flush();
        entityManager.clear();

        User locked = repository.findWithLockById(alice.getId()).orElseThrow();
        locked.deactivate();
        repository.saveAndFlush(locked);
        entityManager.clear();

        assertThat(repository.existsByIdAndActiveTrueAndTokenVersion(alice.getId(), 0)).isFalse();
        assertThat(repository.existsByIdAndActiveTrueAndTokenVersion(alice.getId(), 1)).isFalse();
        assertThat(repository.findByUsernameIgnoreCaseAndActiveTrue("alice_deact")).isEmpty();

        User inactive = repository.findWithLockById(alice.getId()).orElseThrow();
        inactive.reactivate();
        repository.saveAndFlush(inactive);
        entityManager.clear();

        User reloaded = repository.findById(alice.getId()).orElseThrow();
        assertThat(reloaded.isActive()).isTrue();
        assertThat(reloaded.getTokenVersion()).isEqualTo(1);
        assertThat(repository.existsByIdAndActiveTrueAndTokenVersion(alice.getId(), 0)).isFalse();
        assertThat(repository.existsByIdAndActiveTrueAndTokenVersion(alice.getId(), 1)).isTrue();
    }

    @Test
    void hidesPendingAccountDeletionEnforcesForeignKeyAndPreservesOtherAccounts() {
        Instant requestedAt = Instant.parse("2026-12-13T10:00:00Z");
        User alice = new User("alice_del", "hash", "alice.del@example.com", "Alice", UserRole.USER);
        alice.setAvatarKey("avatars/alice/a.png");
        User bob = new User("bob_keep", "hash", "bob.keep@example.com", "Bob", UserRole.USER);
        bob.setAvatarKey("avatars/bob/b.png");
        entityManager.persist(alice);
        entityManager.persist(bob);
        Project aliceProject = new Project(alice, "Alice lab", null);
        Project bobProject = new Project(bob, "Bob lab", null);
        entityManager.persist(aliceProject);
        entityManager.persist(bobProject);
        entityManager.flush();
        entityManager.clear();

        User locked = repository.findForDeletion(alice.getId()).orElseThrow();
        locked.requestDeletion(requestedAt);
        repository.saveAndFlush(locked);
        entityManager.clear();

        // Hidden from admin listing and normal lookups, still tracked for deletion and avatar orphan guard.
        assertThat(repository.searchAccounts(null, null, "", PageRequest.of(0, 10)).getContent())
                .extracting(User::getUsername).containsExactly("bob_keep");
        assertThat(repository.findByIdAndDeletionRequestedAtIsNull(alice.getId())).isEmpty();
        assertThat(repository.findWithLockById(alice.getId())).isEmpty();
        assertThat(repository.findWithLockByEmailIgnoreCase("alice.del@example.com")).isEmpty();
        assertThat(repository.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc())
                .extracting(User::getId).containsExactly(alice.getId());
        assertThat(repository.findAvatarKeys()).contains("avatars/alice/a.png", "avatars/bob/b.png");

        // Once the owned project is marked and removed, the user row can be deleted while Bob stays intact.
        Project doomedProject = projectRepository.findForDeletion(aliceProject.getId(), alice.getId()).orElseThrow();
        doomedProject.requestDeletion(requestedAt);
        projectRepository.saveAndFlush(doomedProject);
        projectRepository.deletePendingWithoutScenarios();
        repository.deleteRow(alice.getId());
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findById(alice.getId())).isEmpty();
        assertThat(repository.findById(bob.getId())).isPresent();
        assertThat(projectRepository.findById(bobProject.getId())).isPresent();
    }

    @Test
    void refusesDeletingUserRowWhileOwnedProjectStillExists() {
        User alice = new User("alice_fk", "hash", "alice.fk@example.com", "Alice", UserRole.USER);
        entityManager.persist(alice);
        entityManager.persist(new Project(alice, "Alice lab", null));
        entityManager.flush();

        assertThatThrownBy(() -> {
            repository.deleteRow(alice.getId());
            entityManager.flush();
        }).isInstanceOfAny(DataIntegrityViolationException.class, PersistenceException.class);
    }

    @Test
    void enforcesDatabaseCheckConstraintPreventingAdminDeletion() {
        User admin = new User("sole_admin_ck", "hash", "admin.ck@example.com", "Admin", UserRole.ADMIN);
        entityManager.persist(admin);
        entityManager.flush();

        assertThatThrownBy(() -> entityManager.createNativeQuery(
                "UPDATE users SET active = false, deletion_requested_at = NOW() WHERE id = :id")
                .setParameter("id", admin.getId())
                .executeUpdate())
                .isInstanceOfAny(DataIntegrityViolationException.class, PersistenceException.class);
    }

    @Test
    void enforcesDatabaseCheckConstraintPreventingActiveAccountDeletion() {
        User ordinary = new User("active_ck", "hash", "active.ck@example.com", "Active", UserRole.USER);
        entityManager.persist(ordinary);
        entityManager.flush();

        assertThatThrownBy(() -> entityManager.createNativeQuery(
                "UPDATE users SET deletion_requested_at = NOW() WHERE id = :id")
                .setParameter("id", ordinary.getId())
                .executeUpdate())
                .isInstanceOfAny(DataIntegrityViolationException.class, PersistenceException.class);
    }
}
