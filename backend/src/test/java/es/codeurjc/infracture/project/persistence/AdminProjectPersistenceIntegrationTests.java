package es.codeurjc.infracture.project.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.AdminProjectSort;
import es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class AdminProjectPersistenceIntegrationTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private ProjectRepository repository;

    @Test
    void filtersOrdersAndPaginatesPublicAndPrivateProjectsIncludingInactiveOwners() {
        User activeOwner = new User("alice_owner", "hash", "alice@example.com", "Alice Owner", UserRole.USER);
        User inactiveOwner = new User("bob_inactive", "hash", "bob@example.com", "Bob Dormant", UserRole.USER);
        inactiveOwner.setActive(false);
        User deletingOwner = new User("charlie_gone", "hash", "charlie@example.com", "Charlie Gone", UserRole.USER);
        deletingOwner.requestDeletion(Instant.parse("2026-12-10T10:00:00Z"));
        entityManager.persist(activeOwner);
        entityManager.persist(inactiveOwner);
        entityManager.persist(deletingOwner);

        Project publicProject = new Project(activeOwner, "Cache_100% lab", "Public benchmark description");
        publicProject.publish(Instant.parse("2026-12-11T10:00:00Z"));
        Project privateOfInactive = new Project(inactiveOwner, "alpha lowercase", "Hidden draft");
        Project decoy = new Project(activeOwner, "CacheX100X lab", "Not matching escaped underscore");
        Project deletingProject = new Project(activeOwner, "Deleting lab", "Should stay hidden");
        deletingProject.requestDeletion(Instant.parse("2026-12-11T12:00:00Z"));
        Project projectOfDeletingOwner = new Project(deletingOwner, "Account deleting lab", null);
        projectOfDeletingOwner.requestDeletion(Instant.parse("2026-12-10T10:00:00Z"));

        entityManager.persist(publicProject);
        entityManager.persist(privateOfInactive);
        entityManager.persist(decoy);
        entityManager.persist(deletingProject);
        entityManager.persist(projectOfDeletingOwner);
        for (int i = 1; i <= 9; i++) {
            entityManager.persist(new Project(activeOwner, "Lab " + String.format("%02d", i), null));
        }
        entityManager.flush();
        entityManager.clear();

        // All non-deleting projects across active and inactive owners (12 total), newest first in RECENT sort.
        Page<Project> page0 = repository.searchAdminProjects(null, "",
                PageRequest.of(0, 10, AdminProjectSort.RECENT.toSort()));
        Page<Project> page1 = repository.searchAdminProjects(null, "",
                PageRequest.of(1, 10, AdminProjectSort.RECENT.toSort()));
        assertThat(page0.getTotalElements()).isEqualTo(12);
        assertThat(page0.getContent()).hasSize(10);
        assertThat(page1.getContent()).hasSize(2);
        assertThat(page0.getContent()).extracting(Project::getId)
                .doesNotContainAnyElementsOf(page1.getContent().stream().map(Project::getId).toList());
        assertThat(page0.getContent().getFirst().getName()).isEqualTo("Lab 09");
        assertThat(page1.getContent().getLast().getName()).isEqualTo("Cache_100% lab");

        // Visibility filters distinguish PUBLIC and PRIVATE cleanly.
        Page<Project> publicOnly = repository.searchAdminProjects(ProjectVisibility.PUBLIC, "",
                PageRequest.of(0, 10, AdminProjectSort.RECENT.toSort()));
        assertThat(publicOnly.getContent()).extracting(Project::getName).containsExactly("Cache_100% lab");

        Page<Project> privateOnly = repository.searchAdminProjects(ProjectVisibility.PRIVATE, "",
                PageRequest.of(0, 20, AdminProjectSort.RECENT.toSort()));
        assertThat(privateOnly.getTotalElements()).isEqualTo(11);
        assertThat(privateOnly.getContent()).extracting(Project::getName)
                .contains("alpha lowercase")
                .doesNotContain("Cache_100% lab", "Deleting lab", "Account deleting lab");

        // Escaped LIKE search matches literal underscore and percent, description, username and displayName.
        Page<Project> byEscaped = repository.searchAdminProjects(null, "%cache\\_100\\%%",
                PageRequest.of(0, 10, AdminProjectSort.RECENT.toSort()));
        assertThat(byEscaped.getContent()).extracting(Project::getName).containsExactly("Cache_100% lab");

        Page<Project> byDescription = repository.searchAdminProjects(null, "%benchmark%",
                PageRequest.of(0, 10, AdminProjectSort.RECENT.toSort()));
        assertThat(byDescription.getContent()).extracting(Project::getName).containsExactly("Cache_100% lab");

        Page<Project> byOwnerUsername = repository.searchAdminProjects(null, "%bob\\_inactive%",
                PageRequest.of(0, 10, AdminProjectSort.RECENT.toSort()));
        assertThat(byOwnerUsername.getContent()).extracting(Project::getName).containsExactly("alpha lowercase");

        Page<Project> byOwnerDisplay = repository.searchAdminProjects(null, "%dormant%",
                PageRequest.of(0, 10, AdminProjectSort.RECENT.toSort()));
        assertThat(byOwnerDisplay.getContent()).extracting(Project::getName).containsExactly("alpha lowercase");
        assertThat(byOwnerDisplay.getContent().getFirst().getOwner().isActive()).isFalse();

        // Name sort orders alphabetically ignoring case (lowercase "alpha lowercase" comes before uppercase "Cache_100%
        // lab").
        Page<Project> byName = repository.searchAdminProjects(null, "",
                PageRequest.of(0, 3, AdminProjectSort.NAME.toSort()));
        assertThat(byName.getContent().getFirst().getName()).isEqualTo("alpha lowercase");
        assertThat(byName.getContent().get(1).getName()).isEqualTo("Cache_100% lab");
    }

    @Test
    void pendingAdminDeletionsExcludeProjectsBelongingToDeletingAccounts() {
        User activeOwner = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        User deletingOwner = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        deletingOwner.requestDeletion(Instant.parse("2026-12-11T09:00:00Z"));
        entityManager.persist(activeOwner);
        entityManager.persist(deletingOwner);

        Project standaloneDeleting = new Project(activeOwner, "Standalone deleting", null);
        standaloneDeleting.requestDeletion(Instant.parse("2026-12-11T10:00:00Z"));
        Scenario stuckScenario = new Scenario(standaloneDeleting, "Stuck scenario", null);
        stuckScenario.requestDeletion(Instant.parse("2026-12-11T10:00:00Z"));

        Project accountDeletingProject = new Project(deletingOwner, "Owned by deleting account", null);
        accountDeletingProject.requestDeletion(Instant.parse("2026-12-11T09:00:00Z"));

        entityManager.persist(standaloneDeleting);
        entityManager.persist(stuckScenario);
        entityManager.persist(accountDeletingProject);
        entityManager.flush();
        entityManager.createQuery("UPDATE Scenario s SET s.deletionError = :err WHERE s.id = :id")
                .setParameter("err", "volume in use")
                .setParameter("id", stuckScenario.getId())
                .executeUpdate();
        entityManager.clear();

        List<AdminPendingProjectDeletion> pending = repository.findAdminPendingDeletions();
        assertThat(pending).containsExactly(
                new AdminPendingProjectDeletion(standaloneDeleting.getId(), "Standalone deleting", "alice",
                        "volume in use"));
    }

    @Test
    void adminUnpublishAndLookupsPreserveOwnerAndHideDeletingProjects() {
        User owner = new User("inactive_alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        owner.setActive(false);
        User other = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        entityManager.persist(owner);
        entityManager.persist(other);

        Project target = new Project(owner, "Published before deactivation", "Keep me");
        target.publish(Instant.parse("2026-12-11T08:00:00Z"));
        Project otherProject = new Project(other, "Other public", "Untouched");
        otherProject.publish(Instant.parse("2026-12-11T08:00:00Z"));
        entityManager.persist(target);
        entityManager.persist(otherProject);
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findOwnerIdById(target.getId())).contains(owner.getId());

        Project locked = repository.findWithLockByIdAndDeletionRequestedAtIsNull(target.getId()).orElseThrow();
        locked.makePrivate();
        repository.saveAndFlush(locked);
        entityManager.clear();

        // Reactivating the owner later must NOT re-publish the project the admin unpublished.
        User reloadedOwner = entityManager.find(User.class, owner.getId());
        reloadedOwner.reactivate();
        entityManager.flush();
        entityManager.clear();

        Project reloadedTarget = repository.findAdminProjectById(target.getId()).orElseThrow();
        assertThat(reloadedTarget.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(reloadedTarget.getPublishedAt()).isNull();
        assertThat(reloadedTarget.getOwner().getId()).isEqualTo(owner.getId());
        assertThat(reloadedTarget.getName()).isEqualTo("Published before deactivation");
        assertThat(reloadedTarget.getDescription()).isEqualTo("Keep me");
        assertThat(repository.findPublicProjectById(target.getId())).isEmpty();

        Project reloadedOther = repository.findPublicProjectById(otherProject.getId()).orElseThrow();
        assertThat(reloadedOther.getVisibility()).isEqualTo(ProjectVisibility.PUBLIC);

        // Once deletion is requested, findAdminProjectById and findWithLockByIdAndDeletionRequestedAtIsNull hide it.
        reloadedTarget.requestDeletion(Instant.parse("2026-12-12T08:00:00Z"));
        repository.saveAndFlush(reloadedTarget);
        entityManager.clear();

        assertThat(repository.findAdminProjectById(target.getId())).isEmpty();
        assertThat(repository.findWithLockByIdAndDeletionRequestedAtIsNull(target.getId())).isEmpty();
        assertThat(repository.findOwnerIdById(target.getId())).contains(owner.getId());
    }
}
