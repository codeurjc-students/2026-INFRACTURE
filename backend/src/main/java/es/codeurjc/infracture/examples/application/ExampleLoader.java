package es.codeurjc.infracture.examples.application;

import es.codeurjc.infracture.examples.application.ExampleData.ExampleAccount;
import es.codeurjc.infracture.examples.application.ExampleData.ExampleProject;
import es.codeurjc.infracture.examples.domain.ExampleRecord;
import es.codeurjc.infracture.examples.persistence.ExampleRecordRepository;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.PasswordPolicyException;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectImporter;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.io.IOException;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

// Loads or removes the examples at startup. It loads only those that were never loaded here: each one is recorded
// with its data in the same transaction, and a recorded example is never created or changed again. It never runs an
// experiment. Only an unknown mode or a missing or rejected password stops the startup; any other failure leaves
// the example for the next one.
@Component
public class ExampleLoader implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ExampleLoader.class);

    private final ExampleMode mode;
    private final String password;
    private final ExampleData data;
    private final ExampleRecordRepository records;
    private final UserService userService;
    private final AccountDeletionService accountDeletionService;
    private final AvatarService avatarService;
    private final ProjectImporter projectImporter;
    private final ProjectRepository projectRepository;
    private final ProjectCoverService coverService;
    private final ObjectStorage storage;
    private final TransactionTemplate transactions;

    public ExampleLoader(
            @Value("${infracture.examples:off}") ExampleMode mode,
            @Value("${infracture.examples.password:}") String password,
            ExampleData data,
            ExampleRecordRepository records,
            UserService userService,
            AccountDeletionService accountDeletionService,
            AvatarService avatarService,
            ProjectImporter projectImporter,
            ProjectRepository projectRepository,
            ProjectCoverService coverService,
            ObjectStorage storage,
            PlatformTransactionManager transactionManager) {
        this.mode = mode;
        this.password = password;
        this.data = data;
        this.records = records;
        this.userService = userService;
        this.accountDeletionService = accountDeletionService;
        this.avatarService = avatarService;
        this.projectImporter = projectImporter;
        this.projectRepository = projectRepository;
        this.coverService = coverService;
        this.storage = storage;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    @Override
    public void run(ApplicationArguments args) {
        if (mode == ExampleMode.LOAD) {
            load();
        } else if (mode == ExampleMode.REMOVE) {
            remove();
        }
    }

    private void load() {
        // Lists show the newest first, so everything is created from last to first.
        for (ExampleAccount account : data.accounts().reversed()) {
            findOrCreate(account).ifPresent(user -> loadProjects(account, user));
        }
        loadImages();
    }

    // Forgetting the account together with its deletion is what lets a later startup load it again.
    private void remove() {
        for (ExampleAccount account : data.accounts()) {
            records.findById(account.key()).ifPresent(loaded -> {
                try {
                    transactions.executeWithoutResult(status -> {
                        findUser(loaded).ifPresent(user -> accountDeletionService.requestAccountDeletion(user.getId()));
                        records.deleteAllByAccountKey(account.key());
                    });
                    log.info("Example account {} is being removed with everything it owns", account.key());
                } catch (RuntimeException e) {
                    log.warn("Example account {} was not removed; the next startup tries again", account.key(), e);
                }
            });
        }
    }

    private Optional<User> findOrCreate(ExampleAccount account) {
        Optional<ExampleRecord> loaded = records.findById(account.key());
        if (loaded.isPresent()) {
            return loaded.flatMap(this::findUser).filter(User::isActive);
        }
        if (userService.existsByUsername(account.username()) || userService.existsByEmail(account.email())) {
            log.warn("Example account {} was not loaded: its username or email is already in use", account.key());
            return Optional.empty();
        }
        try {
            return Optional.of(transactions.execute(status -> {
                User user = userService.createVerifiedUser(account.username(), account.displayName(), account.email(),
                        password);
                records.save(new ExampleRecord(account.key(), account.key(), user.getId()));
                return user;
            }));
        } catch (PasswordPolicyException e) {
            throw new IllegalStateException("The examples are enabled and INFRACTURE_EXAMPLES_PASSWORD is not valid: "
                    + e.getMessage(), e);
        } catch (RuntimeException e) {
            log.warn("Example account {} was not loaded", account.key(), e);
            return Optional.empty();
        }
    }

    private void loadProjects(ExampleAccount account, User user) {
        for (ExampleProject example : account.projects().reversed()) {
            String key = account.projectKey(example);
            if (records.existsById(key)) {
                continue;
            }
            try {
                transactions.executeWithoutResult(status -> {
                    Project project = projectImporter.create(user.getId(), example.draft());
                    records.save(new ExampleRecord(key, account.key(), project.getId()));
                });
            } catch (RuntimeException e) {
                log.warn("Example project {} was not loaded; the next startup tries again: {}", key, e.getMessage());
            }
        }
    }

    // After all the data, so an image storage that is down only leaves the examples without images.
    private void loadImages() {
        try {
            // One call first: without it, every missing image would wait for its own timeout.
            storage.get("examples");
            data.accounts().forEach(this::loadImages);
        } catch (StorageUnavailableException e) {
            log.warn("Some example images were not loaded; the next startup tries again: {}", e.getMessage());
        }
    }

    private void loadImages(ExampleAccount account) {
        try {
            records.findById(account.key()).flatMap(this::findUser).filter(User::isActive).ifPresent(user -> {
                loadAvatar(account, user);
                loadCovers(account);
            });
        } catch (StorageUnavailableException e) {
            throw e;
        } catch (RuntimeException e) {
            log.warn("Some images of {} were not loaded; the next startup tries again", account.key(), e);
        }
    }

    private void loadAvatar(ExampleAccount account, User user) {
        if (records.existsById(account.avatarKey())) {
            return;
        }
        // The owner may have chosen a photo while the storage had not answered yet.
        if (user.getAvatarKey() == null) {
            avatarService.replace(user.getId(), avatarImage(account));
        }
        records.save(new ExampleRecord(account.avatarKey(), account.key(), user.getId()));
    }

    private void loadCovers(ExampleAccount account) {
        List<Long> projectIds = records.findAllById(account.projects().stream().map(account::projectKey).toList())
                .stream().map(ExampleRecord::getResourceId).toList();
        for (Project project : projectRepository.findAllMissingCoverImage(projectIds)) {
            coverService.refreshCover(project.getId(), project.getCoverScenarioId());
        }
    }

    // Found by id, because its owner can change the username and the email. Empty once its deletion is requested.
    private Optional<User> findUser(ExampleRecord account) {
        try {
            return Optional.of(userService.getUserById(account.getResourceId()));
        } catch (NotFoundException e) {
            return Optional.empty();
        }
    }

    private static byte[] avatarImage(ExampleAccount account) {
        try {
            return new ClassPathResource("examples/avatars/" + account.key() + ".png").getContentAsByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("The avatar of " + account.key() + " could not be read", e);
        }
    }
}
