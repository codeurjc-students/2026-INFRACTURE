package es.codeurjc.infracture.project.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.PublicProjectSort;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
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
class ProjectPersistenceIntegrationTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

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
            withCover(project, null, "redis");
        }
        withCover(new Project(alice, "Private lab", "Hidden setup"), null, "redis");
        Project bobPublic = new Project(bob, "Bob public lab", "From inactive owner");
        bobPublic.publish(base.plusSeconds(100));
        withCover(bobPublic, null, "redis");
        Project deleting = new Project(alice, "Deleting lab", null);
        deleting.publish(base.plusSeconds(200));
        withCover(deleting, null, "redis");
        entityManager.createNativeQuery("UPDATE projects SET deletion_requested_at = now() WHERE id = :id")
                .setParameter("id", deleting.getId()).executeUpdate();
        bob.setActive(false);
        entityManager.flush();
        entityManager.clear();

        Page<Project> first = listed("", "", PublicProjectSort.RECENT, 0);
        Page<Project> second = listed("", "", PublicProjectSort.RECENT, 1);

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

        Page<Project> afterReactivation = listed("", "", PublicProjectSort.RECENT, 0);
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

        Page<Project> matched = listed("", "%100\\%\\_literal%", PublicProjectSort.RECENT, 0);
        assertThat(matched.getContent()).extracting(Project::getName).containsExactly("Gateway");

        Page<Project> cacheMatched = listed("", "%cache%", PublicProjectSort.NAME, 0);
        assertThat(cacheMatched.getContent()).extracting(Project::getName).containsExactly("Cache node", "Gateway");
    }

    @Test
    void breaksTiesDeterministicallyByIdForRecentAndNameOrders() {
        Instant sameTime = Instant.parse("2026-10-20T10:00:00Z");
        Project first = new Project(alice, "Alpha", null);
        first.publish(sameTime);
        Project second = new Project(alice, "alpha", null);
        second.publish(sameTime);
        withCover(first, null, "redis");
        withCover(second, null, "redis");
        repository.flush();
        entityManager.clear();

        Page<Project> byRecent = listed("", "", PublicProjectSort.RECENT, 0);
        assertThat(byRecent.getContent()).extracting(Project::getId)
                .containsExactly(second.getId(), first.getId());

        Page<Project> byName = listed("", "", PublicProjectSort.NAME, 0);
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

        Page<Project> allAlice = listed("alice", "", PublicProjectSort.RECENT, 0);
        assertThat(allAlice.getContent()).extracting(Project::getName)
                .containsExactly("Beta queue", "Alpha cache");

        Page<Project> searchedAlice = listed("alice", "%cache%", PublicProjectSort.NAME, 0);
        assertThat(searchedAlice.getContent()).extracting(Project::getName)
                .containsExactly("Alpha cache");

        User managedAlice = entityManager.find(User.class, alice.getId());
        managedAlice.setActive(false);
        entityManager.flush();
        entityManager.clear();

        assertThat(listed("alice", "", PublicProjectSort.RECENT, 0).getContent()).isEmpty();
        assertThat(listed("alice", "%cache%", PublicProjectSort.NAME, 0).getContent()).isEmpty();
    }

    @Test
    void hidesProjectsWithNothingDrawnUnlessSomeoneLooksForThem() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Project drawn = new Project(alice, "Drawn lab", null);
        drawn.publish(now);
        withCover(drawn, null, "redis");
        Project withoutScenarios = new Project(alice, "Bare lab", null);
        withoutScenarios.publish(now.plusSeconds(1));
        repository.save(withoutScenarios);
        Project emptyCover = new Project(alice, "Blank lab", null);
        emptyCover.publish(now.plusSeconds(2));
        withCover(emptyCover, null);
        entityManager.flush();
        entityManager.clear();

        Page<Project> discovered = listed("", "", PublicProjectSort.RECENT, 0);
        assertThat(discovered.getContent()).extracting(Project::getName).containsExactly("Drawn lab");
        assertThat(discovered.getTotalElements()).isEqualTo(1);
        assertThat(listed("", "%lab%", PublicProjectSort.RECENT, 0).getContent()).extracting(Project::getName)
                .containsExactly("Blank lab", "Bare lab", "Drawn lab");
        assertThat(listed("alice", "", PublicProjectSort.RECENT, 0).getContent()).hasSize(3);
    }

    @Test
    void findsAProjectOnceByAnyScenarioThatHasEveryRequestedBlock() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Project single = new Project(alice, "Single", null);
        single.publish(now);
        withCover(single, null, "http-service", "redis");
        Project second = new Project(alice, "Second", null);
        second.publish(now.plusSeconds(1));
        withCover(second, null, "redis");
        withScenario(second, "Pair", null, "http-service", "http-service");
        withScenario(second, "Pair again", null, "http-service", "http-service");
        Project retired = new Project(alice, "Retired", null);
        retired.publish(now.plusSeconds(2));
        withCover(retired, null, "redis");
        entityManager.createNativeQuery("UPDATE scenarios SET deletion_requested_at = now() WHERE id = :id")
                .setParameter("id", withScenario(retired, "Gone", null, "http-service", "http-service").getId())
                .executeUpdate();
        entityManager.flush();
        entityManager.clear();

        assertThat(shown("", ComponentType.REDIS)).containsExactly("Retired: Cover", "Second: Cover", "Single: Cover");
        assertThat(shown("", ComponentType.HTTP_SERVICE)).containsExactly("Second: Pair", "Single: Cover");
        assertThat(shown("", ComponentType.HTTP_SERVICE, ComponentType.HTTP_SERVICE)).containsExactly("Second: Pair");
        // Second has both, but in different scenarios.
        assertThat(shown("", ComponentType.HTTP_SERVICE, ComponentType.REDIS)).containsExactly("Single: Cover");
        assertThat(shown("", ComponentType.WORKER)).isEmpty();
        assertThat(search("", "", List.of(ComponentType.HTTP_SERVICE), PublicProjectSort.RECENT, 0).getTotalElements())
                .isEqualTo(2);
    }

    @Test
    void findsAProjectByTheNameOfAScenarioAndShowsThatOne() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Project shop = new Project(alice, "Shop", null);
        shop.publish(now);
        withCover(shop, null, "http-service");
        withScenario(shop, "Checkout 100%", null, "redis");
        Project checkout = new Project(alice, "Checkout", null);
        checkout.publish(now.plusSeconds(1));
        withCover(checkout, null, "http-service");
        withScenario(checkout, "Spare", null, "redis");
        withScenario(checkout, "Empty checkout", null);
        Project hidden = new Project(alice, "Hidden", null);
        withCover(hidden, null, "redis");
        withScenario(hidden, "Checkout", null, "redis");
        entityManager.flush();
        entityManager.clear();

        assertThat(shown("%checkout%")).containsExactly("Checkout: Cover", "Shop: Checkout 100%");
        assertThat(shown("%0\\%%")).containsExactly("Shop: Checkout 100%");
        // The blocks have to be in the scenario with that name, unless the project itself has it.
        assertThat(shown("%checkout%", ComponentType.REDIS)).containsExactly("Checkout: Spare", "Shop: Checkout 100%");
        assertThat(shown("%checkout%", ComponentType.HTTP_SERVICE)).containsExactly("Checkout: Cover");
    }

    @Test
    void showsAnotherScenarioWhenOnlyTheCoverIsEmpty() {
        Project project = new Project(alice, "Half drawn", null);
        project.publish(Instant.parse("2026-10-20T10:00:00Z"));
        withCover(project, null);
        withScenario(project, "Still empty", null);
        withScenario(project, "Drawn", null, "redis");
        entityManager.flush();
        entityManager.clear();

        assertThat(shown("")).containsExactly("Half drawn: Drawn");
    }

    @Test
    void showsTheCoverRatherThanAnOlderScenario() {
        Project project = new Project(alice, "Two designs", null);
        project.publish(Instant.parse("2026-10-20T10:00:00Z"));
        repository.saveAndFlush(project);
        withScenario(project, "Older", null, "redis");
        withCover(project, null, "redis");
        entityManager.flush();
        entityManager.clear();

        assertThat(shown("", ComponentType.REDIS)).containsExactly("Two designs: Cover");
        assertThat(shown("%older%")).containsExactly("Two designs: Older");
    }

    @Test
    void readsFoundProjectsOnlyWhileTheyArePublic() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Project open = new Project(alice, "Open", null);
        Project deleting = new Project(alice, "Deleting", null);
        Project inactive = new Project(bob, "Inactive", null);
        List.of(open, deleting, inactive).forEach(project -> project.publish(now));
        Project withdrawn = new Project(alice, "Withdrawn", null);
        List<Project> found = repository.saveAllAndFlush(List.of(open, deleting, inactive, withdrawn));
        entityManager.createNativeQuery("UPDATE projects SET deletion_requested_at = now() WHERE id = :id")
                .setParameter("id", deleting.getId()).executeUpdate();
        bob.setActive(false);
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findPublicProjectsByIds(found.stream().map(Project::getId).toList()))
                .extracting(Project::getName).containsExactly("Open");
    }

    @Test
    void ordersByTheLoadOfTheShownScenarioAsANumberWithUnloadedProjectsLast() {
        Instant now = Instant.parse("2026-10-20T10:00:00Z");
        Integer[] loads = { 9, null, 15, 9 };
        for (int index = 0; index < loads.length; index++) {
            Project project = new Project(alice, "Load " + loads[index] + " " + index, null);
            project.publish(now);
            withCover(project, loads[index], "http-service");
        }
        entityManager.flush();
        entityManager.clear();

        assertThat(shownByLoad()).containsExactly("Load 15 2: Cover", "Load 9 3: Cover", "Load 9 0: Cover",
                "Load null 1: Cover");

        Project busy = new Project(alice, "Busy elsewhere", null);
        busy.publish(now);
        withCover(busy, 1, "redis");
        withScenario(busy, "Busy", 40, "http-service", "http-service");
        entityManager.flush();
        entityManager.clear();

        assertThat(shownByLoad()).containsExactly("Load 15 2: Cover", "Load 9 3: Cover", "Load 9 0: Cover",
                "Busy elsewhere: Cover", "Load null 1: Cover");
        assertThat(shownByLoad(ComponentType.HTTP_SERVICE).getFirst()).isEqualTo("Busy elsewhere: Busy");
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

    @Test
    void movesThePinnedProjectsWithoutTouchingThemAndSavingAProjectKeepsItsPlace() {
        Project first = repository.save(new Project(alice, "First", null));
        Project second = repository.save(new Project(alice, "Second", null));
        Project other = repository.save(new Project(bob, "Other", null));
        Project hidden = repository.save(new Project(alice, "Hidden", null));
        List.of(first, second, other).forEach(project -> project.publish(Instant.now()));
        entityManager.flush();
        Instant updatedAt = first.getUpdatedAt();
        repository.pin(first.getId(), 1);
        repository.pin(second.getId(), 2);
        repository.pin(other.getId(), 1);

        repository.unpinAll(alice.getId());
        repository.pin(second.getId(), 1);
        repository.pin(first.getId(), 2);
        repository.pin(hidden.getId(), 3);
        // This copy was loaded before the project had a place.
        second.changeDetails("Second renamed", null);
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findPinned(alice.getId())).extracting(Project::getName)
                .containsExactly("Second renamed", "First");
        assertThat(repository.findPinned(bob.getId())).extracting(Project::getName).containsExactly("Other");
        assertThat(repository.countOwnPublic(List.of(first.getId(), hidden.getId(), other.getId()), alice.getId()))
                .isOne();
        assertThat(repository.findById(first.getId()).orElseThrow().getUpdatedAt())
                .isCloseTo(updatedAt, within(1, ChronoUnit.MICROS));
    }

    private Page<Project> listed(String author, String pattern, PublicProjectSort sort, int page) {
        return search(author, pattern, List.of(), sort, page)
                .map(row -> repository.findById(row.getProjectId()).orElseThrow());
    }

    private List<String> shown(String pattern, ComponentType... blocks) {
        return describe(search("", pattern, List.of(blocks), PublicProjectSort.RECENT, 0));
    }

    private List<String> shownByLoad(ComponentType... blocks) {
        return describe(search("", "", List.of(blocks), PublicProjectSort.LOAD, 0));
    }

    private List<String> describe(Page<PublicProjectRow> rows) {
        return rows.map(row -> repository.findById(row.getProjectId()).orElseThrow().getName() + ": "
                + row.getScenarioName()).getContent();
    }

    private Page<PublicProjectRow> search(String author, String pattern, List<ComponentType> blocks,
            PublicProjectSort sort, int page) {
        return repository.searchPublicProjects(author, pattern,
                blocks.stream().map(Enum::name).collect(Collectors.joining(",")), 0L, sort.name(),
                PageRequest.of(page, 10));
    }

    private Scenario withScenario(Project project, String name, Integer requestsPerSecond, String... templates) {
        Scenario scenario = new Scenario(project, name, null);
        draw(scenario, requestsPerSecond, templates);
        entityManager.persist(scenario);
        entityManager.flush();
        return scenario;
    }

    private Project withCover(Project project, Integer requestsPerSecond, String... templates) {
        repository.saveAndFlush(project);
        project.selectCoverScenario(withScenario(project, "Cover", requestsPerSecond, templates).getId());
        return repository.saveAndFlush(project);
    }

    private static void draw(Scenario scenario, Integer requestsPerSecond, String... templates) {
        List<ComponentDraft> components = Arrays.stream(templates)
                .map(template -> new ComponentDraft(UUID.randomUUID(), template, template, 0, 0,
                        new ComponentConfiguration(null, Map.of())))
                .toList();
        Workload load = requestsPerSecond == null ? null
                : new Workload(components.getFirst().key(), "CONSTANT_HTTP",
                        Map.of("requestsPerSecond", requestsPerSecond), 1);
        scenario.replaceGraph(1, components, List.of(), load, Map.of(
                "http-service", template("http-service", ComponentType.HTTP_SERVICE),
                "redis", template("redis", ComponentType.REDIS)));
    }

    private static ComponentTemplate template(String key, ComponentType type) {
        return new ComponentTemplate(key, key, type, true, new ComponentConfiguration(null, Map.of()));
    }
}
