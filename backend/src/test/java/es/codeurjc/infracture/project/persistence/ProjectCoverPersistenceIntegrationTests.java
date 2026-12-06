package es.codeurjc.infracture.project.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.application.ScenarioService;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
class ProjectCoverPersistenceIntegrationTests {

    private static final String OWNER_EMAIL = "cover-db@example.com";

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.6")
            .withEnv("RUSTFS_ACCESS_KEY", "cover-db-test")
            .withEnv("RUSTFS_SECRET_KEY", "cover-db-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "cover-db-test");
        registry.add("infracture.storage.secret-key", () -> "cover-db-test-secret");
    }

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private ScenarioRepository scenarioRepository;

    @Autowired
    private ProjectService projectService;

    @Autowired
    private ScenarioService scenarioService;

    @Autowired
    private ProjectCoverService coverService;

    @Autowired
    private ObjectStorage storage;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @BeforeEach
    void resetDatabase() {
        jdbcTemplate.update("UPDATE projects SET cover_scenario_id = NULL, cover_image_key = NULL");
        scenarioRepository.deleteAllInBatch();
        projectRepository.deleteAllInBatch();
        userRepository.findByEmail(OWNER_EMAIL)
                .orElseGet(() -> userRepository.saveAndFlush(
                        new User("coverdb", "hash", OWNER_EMAIL, "Cover DB", UserRole.USER)));
    }

    @Test
    void enforcesSameProjectCompositeForeignKeyAndCoverImageInvariantInDatabase() {
        Project projectA = projectService.createProject(OWNER_EMAIL, "Project A", null);
        Project projectB = projectService.createProject(OWNER_EMAIL, "Project B", null);
        Scenario scenarioInB = scenarioService.createScenario(OWNER_EMAIL, projectB.getId(), "B1", null);

        // Cannot point Project A to a scenario owned by Project B.
        assertThatThrownBy(() -> jdbcTemplate.update(
                "UPDATE projects SET cover_scenario_id = ? WHERE id = ?",
                scenarioInB.getId(), projectA.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);

        // Cannot store a cover_image_key without a selected cover_scenario_id.
        assertThatThrownBy(() -> jdbcTemplate.update(
                "UPDATE projects SET cover_image_key = ? WHERE id = ?",
                "covers/" + projectA.getId() + "/orphan.png", projectA.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void concurrentFirstScenarioCreationsSelectOneAndSubsequentCreatesKeepIt() throws Exception {
        Project project = projectService.createProject(OWNER_EMAIL, "First race", null);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Scenario> first = pool.submit(() -> {
                await(start);
                return scenarioService.createScenario(OWNER_EMAIL, project.getId(), "Alpha", null);
            });
            Future<Scenario> second = pool.submit(() -> {
                await(start);
                return scenarioService.createScenario(OWNER_EMAIL, project.getId(), "Beta", null);
            });
            start.countDown();
            Scenario createdA = first.get();
            Scenario createdB = second.get();

            Long selected = projectRepository.findById(project.getId()).orElseThrow().getCoverScenarioId();
            assertThat(selected).isIn(createdA.getId(), createdB.getId());

            scenarioService.createScenario(OWNER_EMAIL, project.getId(), "Gamma", null);
            assertThat(projectRepository.findById(project.getId()).orElseThrow().getCoverScenarioId())
                    .isEqualTo(selected);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void projectRenameWaitsForCoverLockAndPreservesUpdatedCoverKey() throws Exception {
        Project project = projectService.createProject(OWNER_EMAIL, "Initial lab", null);
        Scenario first = scenarioService.createScenario(OWNER_EMAIL, project.getId(), "Main", null);
        saveSingleHttpNode(project.getId(), first.getId(), 1, "api-v1");

        String initialKey = projectRepository.findById(project.getId()).orElseThrow().getCoverImageKey();
        String swappedKey = "covers/" + project.getId() + "/" + UUID.randomUUID() + ".png";
        storage.put(swappedKey, new byte[] { 1, 2, 3, 4 }, "image/png");

        CountDownLatch lockAcquired = new CountDownLatch(1);
        CountDownLatch releaseLock = new CountDownLatch(1);
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> coverSwap = pool.submit(() -> tx.executeWithoutResult(status -> {
                jdbcTemplate.queryForObject("SELECT id FROM projects WHERE id = ? FOR UPDATE", Long.class,
                        project.getId());
                lockAcquired.countDown();
                await(releaseLock);
                jdbcTemplate.update("UPDATE projects SET cover_image_key = ? WHERE id = ?", swappedKey,
                        project.getId());
            }));
            await(lockAcquired);

            Future<Project> rename = pool.submit(
                    () -> projectService.updateProject(OWNER_EMAIL, project.getId(), "Renamed lab", "Updated"));

            // Rename must block on the row lock rather than reading the stale initialKey and clobbering swappedKey.
            assertThatThrownBy(() -> rename.get(250, TimeUnit.MILLISECONDS))
                    .isInstanceOf(TimeoutException.class);

            releaseLock.countDown();
            coverSwap.get(5, TimeUnit.SECONDS);
            Project renamed = rename.get(5, TimeUnit.SECONDS);

            assertThat(renamed.getName()).isEqualTo("Renamed lab");
            assertThat(renamed.getCoverImageKey()).isEqualTo(swappedKey).isNotEqualTo(initialKey);
            assertThat(projectRepository.findById(project.getId()).orElseThrow().getCoverImageKey())
                    .isEqualTo(swappedKey);
        } finally {
            releaseLock.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void concurrentSelectionAndGraphSaveConvergeToValidStoredCoverWithoutLeaks() throws Exception {
        Project project = projectService.createProject(OWNER_EMAIL, "Race lab", null);
        Scenario first = scenarioService.createScenario(OWNER_EMAIL, project.getId(), "First", null);
        Scenario second = scenarioService.createScenario(OWNER_EMAIL, project.getId(), "Second", null);
        saveSingleHttpNode(project.getId(), first.getId(), 1, "first-api");
        saveSingleHttpNode(project.getId(), second.getId(), 1, "second-api");

        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> selectSecond = pool.submit(() -> {
                await(start);
                coverService.selectCoverScenario(OWNER_EMAIL, project.getId(), second.getId());
            });
            Future<?> saveSecond = pool.submit(() -> {
                await(start);
                saveSingleHttpNode(project.getId(), second.getId(), 2, "second-api-v2");
            });
            start.countDown();
            selectSecond.get();
            saveSecond.get();
        } finally {
            pool.shutdownNow();
        }

        Project reloaded = projectRepository.findById(project.getId()).orElseThrow();
        assertThat(reloaded.getCoverScenarioId()).isEqualTo(second.getId());
        assertThat(reloaded.getCoverImageKey()).isNotNull();
        assertThat(storage.get(reloaded.getCoverImageKey())).isPresent();
        assertThat(storage.keys("covers/" + project.getId() + "/")).containsExactly(reloaded.getCoverImageKey());
    }

    private void saveSingleHttpNode(Long projectId, Long scenarioId, int expectedRevision, String nodeName) {
        scenarioService.saveGraph(
                OWNER_EMAIL,
                projectId,
                scenarioId,
                expectedRevision,
                List.of(new ComponentDraft(UUID.randomUUID(), "http-service", nodeName, 100, 120,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))),
                List.of(),
                null);
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
