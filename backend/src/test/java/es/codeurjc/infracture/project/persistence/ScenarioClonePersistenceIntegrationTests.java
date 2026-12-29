package es.codeurjc.infracture.project.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.ScenarioCloneService;
import es.codeurjc.infracture.project.application.ScenarioCloneService.CloneCommand;
import es.codeurjc.infracture.project.application.ScenarioCloneService.ClonedScenario;
import es.codeurjc.infracture.project.application.ScenarioService;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import jakarta.validation.ConstraintViolationException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@TestPropertySource("classpath:admin-test.properties")
class ScenarioClonePersistenceIntegrationTests {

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
    private ScenarioService scenarioService;

    @Autowired
    private ScenarioCloneService cloneService;

    @Autowired
    private ComponentTemplateService templateService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TransactionTemplate transactions;

    @MockitoBean
    private ObjectStorage storage;

    private User alice;
    private User bob;

    @BeforeEach
    void resetData() {
        jdbcTemplate.update("DELETE FROM executions");
        jdbcTemplate.update("DELETE FROM project_stars");
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
        jdbcTemplate.update("DELETE FROM users WHERE role <> 'ADMIN'");
        jdbcTemplate.update("UPDATE component_template SET enabled = true");
        alice = createUser("alice");
        bob = createUser("bob");
    }

    @Test
    void copiesGraphWithNewIdentitiesWithoutExecutionsAndKeepsOriginalAndCopyIndependent() {
        Project sourceProject = createProject(alice, "Source lab", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "Baseline", "Original");

        // Record a finished execution on the original scenario to prove none is copied.
        Instant started = Instant.parse("2026-12-01T10:00:00Z");
        jdbcTemplate.update("""
                INSERT INTO executions (scenario_id, scenario_revision, scenario_name, phase, stop_cause, outcome,
                    created_at, updated_at, released_at)
                VALUES (?, ?, ?, 'RELEASED', 'STOP_REQUESTED', 'COMPLETED', ?, ?, ?)
                """, source.getId(), source.getRevision(), source.getName(),
                Timestamp.from(started), Timestamp.from(started.plusSeconds(30)),
                Timestamp.from(started.plusSeconds(30)));

        ClonedScenario cloned = cloneService.cloneScenario(bob.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(null, "Bob lab", "Copied", "Baseline", null));

        Project newProject = projectRepository.findById(cloned.projectId()).orElseThrow();
        assertThat(newProject.getVisibility()).isEqualTo(ProjectVisibility.PRIVATE);
        assertThat(newProject.getCoverScenarioId()).isEqualTo(cloned.scenario().getId());

        Long copiedExecutions = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM executions WHERE scenario_id = ?", Long.class, cloned.scenario().getId());
        assertThat(copiedExecutions).isZero();

        Scenario reloadedSource = scenarioService.getGraph(alice.getEmail(), sourceProject.getId(), source.getId())
                .scenario();
        Scenario reloadedCopy = scenarioService.getGraph(bob.getEmail(), newProject.getId(), cloned.scenario().getId())
                .scenario();

        assertThat(reloadedCopy.getId()).isNotEqualTo(reloadedSource.getId());
        List<Long> sourceCompIds = reloadedSource.getComponents().stream().map(Component::getId).toList();
        List<UUID> sourceCompKeys = reloadedSource.getComponents().stream().map(Component::getKey).toList();
        assertThat(reloadedCopy.getComponents()).hasSize(2);
        assertThat(reloadedCopy.getComponents()).extracting(Component::getId)
                .doesNotContainAnyElementsOf(sourceCompIds);
        assertThat(reloadedCopy.getComponents()).extracting(Component::getKey)
                .doesNotContainAnyElementsOf(sourceCompKeys);

        Component copiedApi = reloadedCopy.getComponents().stream()
                .filter(c -> c.getName().equals("api")).findFirst().orElseThrow();
        Component copiedCache = reloadedCopy.getComponents().stream()
                .filter(c -> c.getName().equals("cache")).findFirst().orElseThrow();
        assertThat(copiedApi.getPositionX()).isEqualTo(100.0);
        assertThat(copiedApi.getPositionY()).isEqualTo(80.0);
        assertThat(copiedCache.getPositionX()).isEqualTo(320.0);
        assertThat(copiedCache.getPositionY()).isEqualTo(80.0);
        assertThat(reloadedCopy.getConnections())
                .containsExactly(new Connection(copiedApi.getKey(), "cache", copiedCache.getKey()));
        Workload copiedWorkload = reloadedCopy.getWorkload().orElseThrow();
        assertThat(copiedWorkload.targetKey()).isEqualTo(copiedApi.getKey());
        assertThat(copiedWorkload.profile()).isEqualTo("REPEATED_READ");
        assertThat(copiedWorkload.parameters()).containsEntry("requestsPerSecond", 10);
        assertThat(copiedWorkload.seed()).isEqualTo(11);
        assertThat(copiedWorkload.positionX()).isEqualTo(20.0);
        assertThat(copiedWorkload.positionY()).isEqualTo(80.0);

        // Editing the copy's graph never affects the original.
        UUID editedKey = UUID.randomUUID();
        scenarioService.saveGraph(bob.getEmail(), newProject.getId(), cloned.scenario().getId(),
                reloadedCopy.getRevision(),
                List.of(new ComponentDraft(editedKey, "http-service", "edited-api", 10.0, 10.0,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 5)))),
                List.of(), null);
        Scenario originalAfterCopyEdit = scenarioService
                .getGraph(alice.getEmail(), sourceProject.getId(), source.getId()).scenario();
        assertThat(originalAfterCopyEdit.getComponents()).hasSize(2);
        assertThat(originalAfterCopyEdit.getConnections()).hasSize(1);
        assertThat(originalAfterCopyEdit.getWorkload()).isPresent();

        // Editing and deleting the original never affects the copy.
        scenarioService.updateScenario(alice.getEmail(), sourceProject.getId(), source.getId(), "Edited original", "X");
        jdbcTemplate.update("DELETE FROM executions WHERE scenario_id = ?", source.getId());
        transactions.executeWithoutResult(status -> {
            jdbcTemplate.update(
                    "UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL WHERE id = ?",
                    sourceProject.getId());
            scenarioRepository.deleteRow(source.getId());
        });

        Scenario copyAfterOriginalDelete = scenarioService
                .getGraph(bob.getEmail(), newProject.getId(), cloned.scenario().getId()).scenario();
        assertThat(copyAfterOriginalDelete.getName()).isEqualTo("Baseline");
        assertThat(copyAfterOriginalDelete.getDescription()).isEqualTo("Original");
        assertThat(copyAfterOriginalDelete.getComponents()).extracting(Component::getName)
                .containsExactly("edited-api");
    }

    @Test
    void publicCloneStripsUnrecognizedParametersInsertedInDatabaseWhileOwnDuplicateKeepsThem() {
        Project sourceProject = createProject(alice, "Public lab", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "With extra", null);
        // Inject an unrecognized parameter directly into PostgreSQL JSONB to exercise the real PublicGraphProjector.
        jdbcTemplate.update("""
                UPDATE components
                SET parameters = parameters || '{"secretExtra": 42}'::jsonb
                WHERE scenario_id = ? AND template_key = 'http-service'
                """, source.getId());

        ClonedScenario publicCopy = cloneService.cloneScenario(bob.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(null, "Bob copy", null, "Public copy", null));
        ClonedScenario ownCopy = cloneService.cloneScenario(alice.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(sourceProject.getId(), null, null, "Own copy", null));

        Component publicApi =
                scenarioService.getGraph(bob.getEmail(), publicCopy.projectId(), publicCopy.scenario().getId())
                        .scenario().getComponents().stream()
                        .filter(c -> c.getTemplateKey().equals("http-service")).findFirst().orElseThrow();
        Component ownApi = scenarioService.getGraph(alice.getEmail(), ownCopy.projectId(), ownCopy.scenario().getId())
                .scenario().getComponents().stream()
                .filter(c -> c.getTemplateKey().equals("http-service")).findFirst().orElseThrow();

        assertThat(publicApi.getConfiguration().parameters()).doesNotContainKey("secretExtra");
        assertThat(ownApi.getConfiguration().parameters()).containsEntry("secretExtra", 42);
    }

    @Test
    void assignsCoverOnlyWhenTargetProjectHasNoneAndPreservesExistingCover() {
        Project sourceProject = createProject(alice, "Source", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "Base", null);
        Project emptyTarget = createProject(bob, "Empty target", false);
        assertThat(emptyTarget.getCoverScenarioId()).isNull();

        ClonedScenario first = cloneService.cloneScenario(bob.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(emptyTarget.getId(), null, null, "First", null));
        assertThat(projectRepository.findById(emptyTarget.getId()).orElseThrow().getCoverScenarioId())
                .isEqualTo(first.scenario().getId());

        ClonedScenario second = cloneService.cloneScenario(bob.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(emptyTarget.getId(), null, null, "Second", null));
        assertThat(second.scenario().getId()).isNotEqualTo(first.scenario().getId());
        assertThat(projectRepository.findById(emptyTarget.getId()).orElseThrow().getCoverScenarioId())
                .isEqualTo(first.scenario().getId());
    }

    @Test
    void rollsBackFlushedNewProjectWhenScenarioValidationFails() {
        Project sourceProject = createProject(alice, "Source", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "Base", null);
        long projectsBefore = projectRepository.count();
        long scenariosBefore = scenarioRepository.count();

        // Valid new project name is flushed first, then 31-char scenario name fails bean validation.
        assertThatThrownBy(() -> cloneService.cloneScenario(bob.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(null, "Valid new project", null, "x".repeat(31), null)))
                .isInstanceOf(ConstraintViolationException.class);

        assertThat(projectRepository.count()).isEqualTo(projectsBefore);
        assertThat(scenarioRepository.count()).isEqualTo(scenariosBefore);
    }

    @Test
    void rejectsCloneAfterUnpublishWithoutCreatingRows() {
        Project sourceProject = createProject(alice, "Now private", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "Base", null);
        long projectsBefore = projectRepository.count();
        long scenariosBefore = scenarioRepository.count();
        transactions.executeWithoutResult(status -> unpublish(sourceProject));

        assertThatThrownBy(() -> cloneService.cloneScenario(bob.getId(), sourceProject.getId(), source.getId(),
                new CloneCommand(null, "Late copy", null, "Late", null)))
                .isInstanceOf(NotFoundException.class)
                .hasMessage(ScenarioCloneService.NOT_FOUND_MESSAGE);

        assertThat(projectRepository.count()).isEqualTo(projectsBefore);
        assertThat(scenarioRepository.count()).isEqualTo(scenariosBefore);
    }

    @Test
    void completesWholeCloneWhileUnpublishIsNotCommitted() {
        Project sourceProject = createProject(alice, "Soon private", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "Base", null);
        long projectsBefore = projectRepository.count();
        long scenariosBefore = scenarioRepository.count();

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            // The clone must finish while this transaction still holds the source project row.
            ClonedScenario cloned = transactions.execute(status -> {
                unpublish(sourceProject);
                return CompletableFuture.supplyAsync(() -> cloneService.cloneScenario(
                        bob.getId(), sourceProject.getId(), source.getId(),
                        new CloneCommand(null, "Bob lab", null, "In time", null)), pool)
                        .orTimeout(10, TimeUnit.SECONDS)
                        .join();
            });

            assertThat(projectRepository.findById(sourceProject.getId()).orElseThrow().getVisibility())
                    .isEqualTo(ProjectVisibility.PRIVATE);
            assertThat(projectRepository.count()).isEqualTo(projectsBefore + 1);
            assertThat(scenarioRepository.count()).isEqualTo(scenariosBefore + 1);
            Scenario copy = scenarioService
                    .getGraph(bob.getEmail(), cloned.projectId(), cloned.scenario().getId()).scenario();
            UUID apiKey = componentKey(copy, "api");
            assertThat(copy.getComponents()).extracting(Component::getName).containsExactly("api", "cache");
            assertThat(copy.getConnections())
                    .containsExactly(new Connection(apiKey, "cache", componentKey(copy, "cache")));
            assertThat(copy.getWorkload().orElseThrow().targetKey()).isEqualTo(apiKey);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void waitsForOpenGraphSaveAndCopiesOnlyTheNewGraph() throws Exception {
        Project sourceProject = createProject(alice, "Source", true);
        Scenario source = createPopulatedScenario(alice, sourceProject, "Base", null);
        UUID gatewayKey = UUID.randomUUID();
        UUID sessionsKey = UUID.randomUUID();

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<ClonedScenario> clone = transactions.execute(status -> {
                Scenario locked = scenarioRepository
                        .findForUpdateByIdAndProjectId(source.getId(), sourceProject.getId()).orElseThrow();
                locked.replaceGraph(locked.getRevision(),
                        List.of(
                                new ComponentDraft(gatewayKey, "http-service", "gateway", 10.0, 30.0,
                                        new ComponentConfiguration("CACHE_ASIDE", Map.of("responseDelayMs", 45))),
                                new ComponentDraft(sessionsKey, "redis", "sessions", 210.0, 30.0,
                                        new ComponentConfiguration("DEFAULT", Map.of()))),
                        List.of(new Connection(gatewayKey, "cache", sessionsKey)),
                        new Workload(gatewayKey, "REPEATED_READ", Map.of("requestsPerSecond", 25), 99, 1.0, 30.0),
                        templateService.getTemplatesByKey(Set.of("http-service", "redis")));
                scenarioRepository.saveAndFlush(locked);

                Future<ClonedScenario> waiting = pool.submit(() -> cloneService.cloneScenario(
                        bob.getId(), sourceProject.getId(), source.getId(),
                        new CloneCommand(null, "Bob lab", null, "Copy", null)));
                awaitSessionBlockedByThisTransaction();
                assertThat(waiting.isDone()).isFalse();
                return waiting;
            });

            ClonedScenario cloned = clone.get(10, TimeUnit.SECONDS);
            Scenario copy = scenarioService
                    .getGraph(bob.getEmail(), cloned.projectId(), cloned.scenario().getId()).scenario();
            assertThat(copy.getComponents()).extracting(Component::getName).containsExactly("gateway", "sessions");
            UUID copiedGateway = componentKey(copy, "gateway");
            assertThat(copy.getComponents().getFirst().getConfiguration().parameters())
                    .containsEntry("responseDelayMs", 45);
            assertThat(copy.getConnections())
                    .containsExactly(new Connection(copiedGateway, "cache", componentKey(copy, "sessions")));
            Workload workload = copy.getWorkload().orElseThrow();
            assertThat(workload.targetKey()).isEqualTo(copiedGateway);
            assertThat(workload.parameters()).containsEntry("requestsPerSecond", 25);
            assertThat(workload.seed()).isEqualTo(99);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void crossedConcurrentClonesBetweenTwoPublicProjectsCompleteWithoutDeadlock() throws Exception {
        Project projectA = createProject(alice, "Project A", true);
        Scenario scenarioA = createPopulatedScenario(alice, projectA, "Scenario A", null);
        Project projectB = createProject(bob, "Project B", true);
        Scenario scenarioB = createPopulatedScenario(bob, projectB, "Scenario B", null);

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<ClonedScenario> aToB = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return cloneService.cloneScenario(bob.getId(), projectA.getId(), scenarioA.getId(),
                        new CloneCommand(projectB.getId(), null, null, "From A", null));
            });
            Future<ClonedScenario> bToA = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return cloneService.cloneScenario(alice.getId(), projectB.getId(), scenarioB.getId(),
                        new CloneCommand(projectA.getId(), null, null, "From B", null));
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();

            ClonedScenario resultAB = aToB.get(10, TimeUnit.SECONDS);
            ClonedScenario resultBA = bToA.get(10, TimeUnit.SECONDS);
            assertThat(resultAB.projectId()).isEqualTo(projectB.getId());
            assertThat(resultBA.projectId()).isEqualTo(projectA.getId());
        } finally {
            pool.shutdownNow();
        }
    }

    private void unpublish(Project project) {
        Project locked = projectRepository.findWithLockByIdAndOwnerId(project.getId(), alice.getId()).orElseThrow();
        locked.makePrivate();
        projectRepository.saveAndFlush(locked);
    }

    private static UUID componentKey(Scenario scenario, String name) {
        return scenario.getComponents().stream()
                .filter(component -> component.getName().equals(name)).findFirst().orElseThrow().getKey();
    }

    // Must run inside the transaction that holds the lock, on its own connection.
    private void awaitSessionBlockedByThisTransaction() {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM pg_locks
                    WHERE NOT granted AND pg_backend_pid() = ANY (pg_blocking_pids(pid)))
                """, Boolean.class))) {
            assertThat(System.nanoTime()).as("the clone waits for the open graph save").isLessThan(deadline);
            try {
                new CountDownLatch(1).await(20, TimeUnit.MILLISECONDS);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(exception);
            }
        }
    }

    private User createUser(String username) {
        return userRepository.saveAndFlush(new User(
                username, "hash", username + "@example.com", username, UserRole.USER));
    }

    private Project createProject(User owner, String name, boolean isPublic) {
        return transactions.execute(status -> {
            Project project = new Project(owner, name, null);
            if (isPublic) {
                project.publish(Instant.parse("2026-12-01T09:00:00Z"));
            }
            return projectRepository.saveAndFlush(project);
        });
    }

    private Scenario createPopulatedScenario(User owner, Project project, String name, String description) {
        Scenario scenario = scenarioService.createScenario(owner.getEmail(), project.getId(), name, description);
        UUID apiKey = UUID.randomUUID();
        UUID cacheKey = UUID.randomUUID();
        return scenarioService.saveGraph(owner.getEmail(), project.getId(), scenario.getId(), 1,
                List.of(
                        new ComponentDraft(apiKey, "http-service", "api", 100.0, 80.0,
                                new ComponentConfiguration("CACHE_ASIDE", Map.of("responseDelayMs", 20))),
                        new ComponentDraft(cacheKey, "redis", "cache", 320.0, 80.0,
                                new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(apiKey, "cache", cacheKey)),
                new Workload(apiKey, "REPEATED_READ", Map.of("requestsPerSecond", 10), 11, 20.0, 80.0))
                .scenario();
    }
}
