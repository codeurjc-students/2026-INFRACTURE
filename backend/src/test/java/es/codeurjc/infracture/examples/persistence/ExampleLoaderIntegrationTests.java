package es.codeurjc.infracture.examples.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.examples.application.ExampleData;
import es.codeurjc.infracture.examples.application.ExampleLoader;
import es.codeurjc.infracture.examples.application.ExampleMode;
import es.codeurjc.infracture.identity.TestImages;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.EmailChangeService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.application.VerificationCodeService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectImporter;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.shared.TestDatabase;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.Pageable;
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

// Calls the loader as each startup does, against real PostgreSQL and image storage.
@SpringBootTest
@TestPropertySource(locations = "classpath:admin-test.properties", properties = "infracture.verification.resend-cooldown=0s")
@Testcontainers
class ExampleLoaderIntegrationTests {

    private static final String PASSWORD = "An example password 2026!";
    private static final List<String> TABLES = List.of("example_records", "users", "projects", "scenarios",
            "components", "connections", "scenario_workload", "component_template", "executions");

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Container
    static final GenericContainer<?> rustfs = new GenericContainer<>("rustfs/rustfs:1.0.7")
            .withEnv("RUSTFS_ACCESS_KEY", "examples-test")
            .withEnv("RUSTFS_SECRET_KEY", "examples-test-secret")
            .withExposedPorts(9000)
            .waitingFor(Wait.forHttp("/health").forPort(9000));

    @DynamicPropertySource
    static void storage(DynamicPropertyRegistry registry) {
        registry.add("infracture.storage.endpoint",
                () -> "http://%s:%d".formatted(rustfs.getHost(), rustfs.getMappedPort(9000)));
        registry.add("infracture.storage.access-key", () -> "examples-test");
        registry.add("infracture.storage.secret-key", () -> "examples-test-secret");
    }

    @Autowired
    private ExampleData data;

    @Autowired
    private ExampleRecordRepository records;

    @Autowired
    private UserService userService;

    @Autowired
    private EmailChangeService emailChangeService;

    @Autowired
    private VerificationCodeService verificationCodeService;

    @Autowired
    private AvatarService avatarService;

    @Autowired
    private ProjectImporter projectImporter;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private ProjectService projectService;

    @Autowired
    private ProjectCoverService coverService;

    @Autowired
    private DeletionService deletionService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private ComponentTemplateService templateService;

    @Autowired
    private ObjectStorage storage;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void emptyInstallation() {
        jdbc.update("UPDATE projects SET cover_image_key = NULL, cover_scenario_id = NULL");
        jdbc.update("DELETE FROM scenarios");
        jdbc.update("DELETE FROM projects");
        jdbc.update("DELETE FROM users WHERE role <> 'ADMIN'");
        jdbc.update("DELETE FROM example_records");
        jdbc.update("UPDATE component_template SET enabled = TRUE");
        storage.keys("").forEach(storage::delete);
    }

    @Test
    void loadsTheExamplesWithTheirImagesAndNoExperiment() {
        startWithExamples();

        assertThat(count("users WHERE role = 'USER'")).isEqualTo(2);
        assertThat(count("projects WHERE visibility = 'PUBLIC' AND published_at IS NOT NULL")).isEqualTo(12);
        assertThat(count("projects WHERE visibility = 'PRIVATE'")).isEqualTo(4);
        assertThat(count("scenarios")).isEqualTo(26);
        assertThat(count("scenario_workload")).isEqualTo(26);
        assertThat(count("executions")).isZero();
        assertThat(count("projects WHERE cover_image_key IS NULL")).isZero();
        assertThat(storage.keys("avatars/")).hasSize(2)
                .containsExactlyInAnyOrderElementsOf(
                        jdbc.queryForList("SELECT avatar_key FROM users WHERE avatar_key IS NOT NULL", String.class));
        assertThat(storage.keys("covers/")).hasSize(16).containsExactlyInAnyOrderElementsOf(
                jdbc.queryForList("SELECT cover_image_key FROM projects", String.class));
    }

    @Test
    void restartsWithExamplesOnOrOffChangeNoRowAndNoImage() {
        User owner = userService.registerUser("realuser", "Real User", "real@example.com",
                "A real user password 2026!");
        projectService.createProject(owner.getEmail(), "Own project", null);
        startWithExamples();
        Map<String, Object> before = everything();

        startWithExamples();
        startWithExamples();
        startWithoutExamples();

        assertThat(everything()).isEqualTo(before);
        assertThat(projectService.getOwnProjects("real@example.com",
                Pageable.ofSize(10))).hasSize(1);
    }

    @Test
    void respectsWhatTheOwnerChangedOrDeleted() {
        startWithExamples();
        User marta = userService.getUserByEmail("marta@example.com");
        userService.changePassword(marta.getId(), PASSWORD, "Another owner password 2026!");
        userService.updateProfile(marta.getId(), "Marta Renamed", "marta_two", null);
        changeEmail(marta.getId(), "marta.two@example.com", "Another owner password 2026!");
        avatarService.replace(marta.getId(), TestImages.png(200, 200));
        Long crud = projectId("CRUD API");
        projectService.updateProject("marta.two@example.com", crud, "My own name", null);
        deletionService.requestProjectDeletion(marta.getId(), projectId("Hello HTTP"));
        finishDeletions();
        Map<String, Object> before = everything();

        startWithExamples();

        assertThat(everything()).isEqualTo(before);
        assertThat(count("projects WHERE name IN ('Hello HTTP', 'CRUD API')")).isZero();
    }

    @Test
    void removeDeletesOnlyTheExamplesAndLoadBringsThemBack() {
        User owner = userService.registerUser("realuser", "Real User", "real@example.com",
                "A real user password 2026!");
        projectService.createProject(owner.getEmail(), "Own project", null);
        avatarService.replace(owner.getId(), TestImages.png(200, 200));
        Map<String, Object> before = everything();
        startWithExamples();
        User marta = userService.getUserByEmail("marta@example.com");
        userService.updateProfile(marta.getId(), "Marta Renamed", "marta_two", null);
        projectService.createProject(marta.getEmail(), "Created as Marta", null);

        startRemovingExamples();
        finishDeletions();

        assertThat(everything()).isEqualTo(before);
        startRemovingExamples();
        assertThat(everything()).isEqualTo(before);

        startWithExamples();

        assertThat(count("users WHERE username IN ('marta', 'iker') AND avatar_key IS NOT NULL")).isEqualTo(2);
        assertThat(count("projects WHERE cover_image_key IS NOT NULL")).isEqualTo(16);
        assertThat(count("scenarios")).isEqualTo(26);
    }

    @Test
    void removeFindsTheExampleByIdAndKeepsARealAccountThatTookItsNameAndEmail() {
        startWithExamples();
        Long example = userService.getUserByEmail("marta@example.com").getId();
        userService.updateProfile(example, "Marta Renamed", "marta_two", null);
        changeEmail(example, "marta.two@example.com", PASSWORD);
        Long real = userService.registerUser("marta", "Real Marta", "marta@example.com", "A real user password 2026!")
                .getId();

        startRemovingExamples();
        finishDeletions();

        assertThat(jdbc.queryForList("SELECT id FROM users WHERE role = 'USER'", Long.class)).containsExactly(real);
        assertThat(count("projects")).isZero();
    }

    @Test
    void anAccountDeletedByTheAdministratorComesBackOnlyAfterRemove() {
        startWithExamples();
        accountDeletionService.requestAccountDeletion(userService.getUserByEmail("marta@example.com").getId());
        finishDeletions();

        startWithoutExamples();
        startWithExamples();
        assertThat(count("users WHERE username = 'marta'")).isZero();

        startRemovingExamples();
        finishDeletions();
        startWithExamples();

        assertThat(count("users WHERE username IN ('marta', 'iker')")).isEqualTo(2);
        assertThat(count("projects")).isEqualTo(16);
    }

    @Test
    void aRealAccountWithTheSameNameIsNeitherAdoptedNorChanged() {
        User real = userService.registerUser("marta", "Real Marta", "real.marta@example.com",
                "A real user password 2026!");

        startWithExamples();

        User kept = userService.getUserById(real.getId());
        assertThat(kept.getDisplayName()).isEqualTo("Real Marta");
        assertThat(kept.getEncodedPassword()).isEqualTo(real.getEncodedPassword());
        assertThat(kept.getAvatarKey()).isNull();
        assertThat(count("projects WHERE owner_id = " + real.getId())).isZero();
        assertThat(count("projects")).isEqualTo(5);
    }

    @Test
    void aDisabledTemplateLeavesItsProjectsForAnotherStartup() {
        templateService.updateTemplate("rabbitmq", null, false);
        startWithExamples();
        assertThat(count("projects")).isEqualTo(12);
        assertThat(count("projects p WHERE NOT EXISTS (SELECT 1 FROM scenarios s WHERE s.project_id = p.id)")).isZero();

        templateService.updateTemplate("rabbitmq", null, true);
        startWithExamples();

        assertThat(count("projects")).isEqualTo(16);
    }

    @Test
    void imagesThatCouldNotBeStoredArriveInALaterStartup() {
        start(ExampleMode.LOAD, new UnavailableStorage());
        assertThat(count("projects")).isEqualTo(16);
        assertThat(count("projects WHERE cover_image_key IS NOT NULL")).isZero();
        assertThat(count("users WHERE avatar_key IS NOT NULL")).isZero();

        startWithExamples();

        assertThat(count("projects WHERE cover_image_key IS NOT NULL")).isEqualTo(16);
        assertThat(count("users WHERE avatar_key IS NOT NULL")).isEqualTo(2);
    }

    // The scheduled steps may be running at the same time, so it repeats them until nothing is pending.
    private void finishDeletions() {
        await().atMost(Duration.ofSeconds(20)).until(() -> {
            deletionService.completePending();
            accountDeletionService.completePending();
            return count("projects WHERE deletion_requested_at IS NOT NULL") == 0
                    && count("users WHERE deletion_requested_at IS NOT NULL") == 0;
        });
    }

    private void startWithExamples() {
        start(ExampleMode.LOAD, storage);
    }

    private void startWithoutExamples() {
        start(ExampleMode.OFF, storage);
    }

    private void startRemovingExamples() {
        start(ExampleMode.REMOVE, storage);
    }

    private void start(ExampleMode mode, ObjectStorage imageStorage) {
        new ExampleLoader(mode, mode == ExampleMode.LOAD ? PASSWORD : "", data, records, userService,
                accountDeletionService, avatarService, projectImporter, projectRepository, coverService, imageStorage,
                transactionManager).run(null);
    }

    // Every row of the tables the examples could touch, and every stored image.
    private Map<String, Object> everything() {
        Map<String, Object> state = new LinkedHashMap<>();
        for (String table : TABLES) {
            state.put(table, jdbc.queryForList("SELECT t::text FROM " + table + " t ORDER BY 1", String.class));
        }
        state.put("images", storage.keys("").stream().sorted().toList());
        return state;
    }

    private Long projectId(String name) {
        return jdbc.queryForObject("SELECT id FROM projects WHERE name = ?", Long.class, name);
    }

    private void changeEmail(Long userId, String newEmail, String password) {
        emailChangeService.requestChange(userId, newEmail, password);
        String code = new TransactionTemplate(transactionManager).execute(status -> {
            User locked = userService.requireActiveLockedUser(userId);
            return verificationCodeService.issueCode(
                    locked.getId(), VerificationCodePurpose.EMAIL_CHANGE, newEmail);
        });
        emailChangeService.confirmChange(userId, code);
    }

    private int count(String from) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM " + from, Integer.class);
    }

    private static final class UnavailableStorage implements ObjectStorage {

        @Override
        public void put(String key, byte[] content, String contentType) {
            throw unavailable();
        }

        @Override
        public Optional<StoredObject> get(String key) {
            throw unavailable();
        }

        @Override
        public void delete(String key) {
            throw unavailable();
        }

        @Override
        public List<String> keys(String prefix) {
            throw unavailable();
        }

        private static StorageUnavailableException unavailable() {
            return new StorageUnavailableException(new IllegalStateException("The storage is down"));
        }
    }
}
