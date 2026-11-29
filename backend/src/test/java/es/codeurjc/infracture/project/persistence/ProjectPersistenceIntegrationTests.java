package es.codeurjc.infracture.project.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.PublicProjectSort;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceException;
import java.time.Instant;
import java.util.List;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
class ProjectPersistenceIntegrationTests {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private ProjectRepository repository;

    private User alice;
    private User bob;

    @BeforeEach
    void createAccounts() {
        alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        bob = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        entityManager.persist(alice);
        entityManager.persist(bob);
    }

    @Test
    void persistsOwnerDetailsVisibilityAndTimestampsAcrossReopening() {
        Project project = repository.saveAndFlush(new Project(alice, "Cache lab", "Redis in front of PostgreSQL"));
        entityManager.clear();

        Project saved = repository.findById(project.getId()).orElseThrow();
        assertThat(saved.getOwner().getId()).isEqualTo(alice.getId());
        assertThat(saved.getName()).isEqualTo("Cache lab");
        assertThat(saved.getDescription()).isEqualTo("Redis in front of PostgreSQL");
        assertThat(saved.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(saved.getPublishedAt()).isNull();
        assertThat(saved.getUpdatedAt()).isEqualTo(saved.getCreatedAt());

        Instant createdAt = saved.getCreatedAt();
        Instant beforeUpdate = Instant.now().truncatedTo(ChronoUnit.MICROS);
        saved.changeDetails("Renamed lab", null);
        saved.publish(beforeUpdate);
        entityManager.flush();
        entityManager.clear();

        Project updated = repository.findById(project.getId()).orElseThrow();
        assertThat(updated.getName()).isEqualTo("Renamed lab");
        assertThat(updated.getDescription()).isNull();
        assertThat(updated.getVisibility()).isEqualTo(ProjectVisibility.PUBLIC);
        assertThat(updated.getPublishedAt()).isEqualTo(beforeUpdate);
        assertThat(updated.getCreatedAt()).isEqualTo(createdAt);
        assertThat(updated.getUpdatedAt()).isAfterOrEqualTo(beforeUpdate);
    }

    @Test
    void pagesOnlyOwnProjectsNewestFirst() {
        for (int number = 1; number <= 11; number++) {
            repository.save(new Project(alice, "Alice lab " + number, null));
        }
        repository.save(new Project(bob, "Bob lab", null));
        repository.flush();

        Page<Project> first = repository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(
                alice.getId(), PageRequest.of(0, 10));
        Page<Project> second = repository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(
                alice.getId(), PageRequest.of(1, 10));

        assertThat(first.getTotalElements()).isEqualTo(11);
        assertThat(first.getContent()).hasSize(10).first().extracting(Project::getName).isEqualTo("Alice lab 11");
        assertThat(second.getContent()).extracting(Project::getName).containsExactly("Alice lab 1");
        assertThat(first.getContent()).extracting(project -> project.getOwner().getId()).containsOnly(alice.getId());
    }

    @Test
    void findsProjectByIdOnlyForItsOwner() {
        Project project = repository.saveAndFlush(new Project(alice, "Private lab", null));

        assertThat(repository.findByIdAndOwnerId(project.getId(), alice.getId())).contains(project);
        assertThat(repository.findByIdAndOwnerId(project.getId(), bob.getId())).isEmpty();
    }

    @Test
    void pagesPublicProjectsExcludingPrivateAndInactiveAccountsAndRestoresOnReactivation() {
        Instant base = Instant.parse("2026-10-20T10:00:00Z");
        for (int number = 1; number <= 11; number++) {
            Project project = new Project(alice, "Public lab " + number, "Shared setup " + number);
            project.publish(base.plusSeconds(number));
            repository.save(project);
        }
        repository.save(new Project(alice, "Private lab", "Hidden setup"));
        Project bobPublic = new Project(bob, "Bob public lab", "From inactive owner");
        bobPublic.publish(base.plusSeconds(100));
        repository.save(bobPublic);
        bob.setActive(false);
        entityManager.flush();
        entityManager.clear();

        Page<Project> first = repository.findAllPublicProjects("",
                PageRequest.of(0, 10, PublicProjectSort.RECENT.toSort()));
        Page<Project> second = repository.findAllPublicProjects("",
                PageRequest.of(1, 10, PublicProjectSort.RECENT.toSort()));

        assertThat(first.getTotalElements()).isEqualTo(11);
        assertThat(first.getContent()).hasSize(10);
        assertThat(first.getContent().get(0).getName()).isEqualTo("Public lab 11");
        assertThat(first.getContent().get(0).getOwner().getUsername()).isEqualTo("alice");
        assertThat(second.getContent()).extracting(Project::getName).containsExactly("Public lab 1");
        assertThat(repository.findPublicProjectById(bobPublic.getId())).isEmpty();

        // Reactivating Bob restores his already-public project without changing its visibility.
        User managedBob = entityManager.find(User.class, bob.getId());
        managedBob.setActive(true);
        entityManager.flush();
        entityManager.clear();

        Page<Project> afterReactivation = repository.findAllPublicProjects("",
                PageRequest.of(0, 10, PublicProjectSort.RECENT.toSort()));
        assertThat(afterReactivation.getTotalElements()).isEqualTo(12);
        assertThat(afterReactivation.getContent().get(0).getName()).isEqualTo("Bob public lab");
        assertThat(repository.findPublicProjectById(bobPublic.getId())).isPresent();
    }

    @Test
    void searchesPublicProjectsWithoutLeakingPrivateDescriptionMatchesOrWildcardMatches() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Project publicByDesc = new Project(alice, "Gateway", "Uses 100%_literal Redis cache");
        publicByDesc.publish(now);
        Project publicNoDesc = new Project(alice, "Cache node", null);
        publicNoDesc.publish(now.plusSeconds(1));
        Project privateByDesc = new Project(alice, "Secret", "Uses 100%_literal Redis cache");
        repository.save(publicByDesc);
        repository.save(publicNoDesc);
        repository.save(privateByDesc);
        repository.flush();
        entityManager.clear();

        Page<Project> matched = repository.searchPublicProjects("", "%100\\%\\_literal%",
                PageRequest.of(0, 10, PublicProjectSort.RECENT.toSort()));
        assertThat(matched.getContent()).extracting(Project::getName).containsExactly("Gateway");

        Page<Project> cacheMatched = repository.searchPublicProjects("", "%cache%",
                PageRequest.of(0, 10, PublicProjectSort.NAME.toSort()));
        assertThat(cacheMatched.getContent()).extracting(Project::getName).containsExactly("Cache node", "Gateway");
    }

    @Test
    void breaksTiesDeterministicallyByIdForRecentAndNameOrders() {
        Instant sameTime = Instant.parse("2026-10-20T10:00:00Z");
        Project first = new Project(alice, "Alpha", null);
        first.publish(sameTime);
        Project second = new Project(alice, "alpha", null);
        second.publish(sameTime);
        repository.save(first);
        repository.save(second);
        repository.flush();
        entityManager.clear();

        Page<Project> byRecent = repository.findAllPublicProjects("",
                PageRequest.of(0, 10, PublicProjectSort.RECENT.toSort()));
        assertThat(byRecent.getContent()).extracting(Project::getId)
                .containsExactly(second.getId(), first.getId());

        Page<Project> byName = repository.findAllPublicProjects("",
                PageRequest.of(0, 10, PublicProjectSort.NAME.toSort()));
        assertThat(byName.getContent()).extracting(Project::getId)
                .containsExactly(first.getId(), second.getId());
    }

    @Test
    void queriesPublicProjectsByOwnerExcludingPrivateOtherOwnersAndInactiveAccount() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Project alicePublic1 = new Project(alice, "Alpha cache", "Redis setup");
        alicePublic1.publish(now);
        Project alicePublic2 = new Project(alice, "Beta queue", "RabbitMQ setup");
        alicePublic2.publish(now.plusSeconds(10));
        Project alicePrivate = new Project(alice, "Private cache", "Secret Redis setup");
        Project bobPublic = new Project(bob, "Bob cache", "Other author public");
        bobPublic.publish(now.plusSeconds(20));
        repository.saveAll(List.of(alicePublic1, alicePublic2, alicePrivate, bobPublic));
        repository.flush();
        entityManager.clear();

        Page<Project> allAlice = repository.findAllPublicProjects("alice",
                PageRequest.of(0, 10, PublicProjectSort.RECENT.toSort()));
        assertThat(allAlice.getContent()).extracting(Project::getName)
                .containsExactly("Beta queue", "Alpha cache");

        Page<Project> searchedAlice = repository.searchPublicProjects("alice", "%cache%",
                PageRequest.of(0, 10, PublicProjectSort.NAME.toSort()));
        assertThat(searchedAlice.getContent()).extracting(Project::getName)
                .containsExactly("Alpha cache");

        User managedAlice = entityManager.find(User.class, alice.getId());
        managedAlice.setActive(false);
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findAllPublicProjects("alice",
                PageRequest.of(0, 10, PublicProjectSort.RECENT.toSort())).getContent()).isEmpty();
        assertThat(repository.searchPublicProjects("alice", "%cache%",
                PageRequest.of(0, 10, PublicProjectSort.NAME.toSort())).getContent()).isEmpty();
    }

    @Test
    void rejectsProjectsWithoutExistingOwner() {
        assertThatThrownBy(() -> entityManager.createNativeQuery("""
                INSERT INTO projects (owner_id, name, created_at, updated_at)
                VALUES (-1, 'Orphan', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """).executeUpdate())
                .isInstanceOf(PersistenceException.class)
                .hasMessageContaining("fk_projects_owner");
    }

    @Test
    void rejectsProjectsWithBlankName() {
        assertThatThrownBy(() -> entityManager.createNativeQuery("""
                INSERT INTO projects (owner_id, name, created_at, updated_at)
                VALUES (:owner, '   ', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """).setParameter("owner", alice.getId()).executeUpdate())
                .isInstanceOf(PersistenceException.class)
                .hasMessageContaining("ck_projects_name_not_blank");
    }

    @Test
    void rejectsInvalidVisibility() {
        assertThatThrownBy(() -> entityManager.createNativeQuery("""
                INSERT INTO projects (owner_id, name, visibility, created_at, updated_at)
                VALUES (:owner, 'Bad vis', 'SECRET', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """).setParameter("owner", alice.getId()).executeUpdate())
                .isInstanceOf(PersistenceException.class)
                .hasMessageContaining("ck_projects_visibility");
    }

    @Test
    void rejectsMismatchedPublishedAtForPublicVisibility() {
        assertThatThrownBy(() -> entityManager.createNativeQuery("""
                INSERT INTO projects (owner_id, name, visibility, published_at, created_at, updated_at)
                VALUES (:owner, 'Public no date', 'PUBLIC', NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """).setParameter("owner", alice.getId()).executeUpdate())
                .isInstanceOf(PersistenceException.class)
                .hasMessageContaining("ck_projects_published_at_matches_visibility");
    }
}
