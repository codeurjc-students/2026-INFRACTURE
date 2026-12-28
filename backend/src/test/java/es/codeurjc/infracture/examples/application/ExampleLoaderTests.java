package es.codeurjc.infracture.examples.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.examples.domain.ExampleRecord;
import es.codeurjc.infracture.examples.persistence.ExampleRecordRepository;
import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.PasswordPolicyException;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectImporter;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;

class ExampleLoaderTests {

    private static final String PASSWORD = "An example password 2026!";
    private static final int PROJECTS = 16;

    private final Map<String, ExampleRecord> loaded = new HashMap<>();
    private final ExampleRecordRepository records = mock(ExampleRecordRepository.class);
    private final UserService userService = mock(UserService.class);
    private final AccountDeletionService accountDeletionService = mock(AccountDeletionService.class);
    private final AvatarService avatarService = mock(AvatarService.class);
    private final ProjectImporter projectImporter = mock(ProjectImporter.class);
    private final ProjectRepository projectRepository = mock(ProjectRepository.class);
    private final ProjectCoverService coverService = mock(ProjectCoverService.class);
    private final ObjectStorage storage = mock(ObjectStorage.class);
    private final User marta = user(1L, "marta");
    private final User iker = user(2L, "iker");

    @BeforeEach
    void startWithAnEmptyInstallation() {
        when(records.findById(anyString())).thenAnswer(call -> Optional.ofNullable(loaded.get(call.getArgument(0))));
        when(records.existsById(anyString())).thenAnswer(call -> loaded.containsKey(call.<String>getArgument(0)));
        when(records.save(any())).thenAnswer(call -> {
            ExampleRecord saved = call.getArgument(0);
            loaded.put(saved.getKey(), saved);
            return saved;
        });
        when(userService.createVerifiedUser(eq("marta"), anyString(), anyString(), any())).thenReturn(marta);
        when(userService.createVerifiedUser(eq("iker"), anyString(), anyString(), any())).thenReturn(iker);
        when(userService.getUserById(1L)).thenReturn(marta);
        when(userService.getUserById(2L)).thenReturn(iker);
        when(projectImporter.create(anyLong(), any())).thenReturn(mock(Project.class));
    }

    @Test
    void loadsEveryExampleOnceAndNothingOnTheNextStartup() {
        start(ExampleMode.LOAD);
        start(ExampleMode.LOAD);

        verify(userService, times(2)).createVerifiedUser(anyString(), anyString(), anyString(), eq(PASSWORD));
        verify(projectImporter, times(PROJECTS)).create(anyLong(), any());
        verify(avatarService, times(2)).replace(anyLong(), any());
        assertThat(loaded).hasSize(2 + 2 + PROJECTS);
    }

    @Test
    void offNeitherLoadsNorRemovesAnything() {
        start(ExampleMode.OFF);

        verifyNoInteractions(records, userService, accountDeletionService, avatarService, projectImporter, coverService,
                storage);
    }

    @Test
    void removeDeletesAndForgetsOnlyTheLoadedAccounts() {
        start(ExampleMode.LOAD);
        loaded.remove("iker");

        start(ExampleMode.REMOVE);

        verify(accountDeletionService).requestAccountDeletion(1L);
        verify(accountDeletionService, never()).requestAccountDeletion(2L);
        verify(records).deleteAllByAccountKey("marta");
        verify(records, never()).deleteAllByAccountKey("iker");
    }

    @Test
    void anAccountThatCannotBeRemovedIsKeptForTheNextStartupAndDoesNotBlockTheOther() {
        start(ExampleMode.LOAD);
        doThrow(new IllegalStateException("database down")).when(accountDeletionService).requestAccountDeletion(1L);

        start(ExampleMode.REMOVE);

        verify(records, never()).deleteAllByAccountKey("marta");
        verify(accountDeletionService).requestAccountDeletion(2L);
        verify(records).deleteAllByAccountKey("iker");
    }

    @Test
    void aRejectedPasswordStopsTheStartupWithoutShowingIt() {
        when(userService.createVerifiedUser(anyString(), anyString(), anyString(), any()))
                .thenThrow(new PasswordPolicyException("Password must contain between 15 and 128 characters"));

        assertThatThrownBy(() -> start(ExampleMode.LOAD)).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("INFRACTURE_EXAMPLES_PASSWORD")
                .hasMessageNotContaining(PASSWORD);
    }

    @Test
    void neverAdoptsARealAccountWithTheSameUsernameOrEmail() {
        when(userService.existsByUsername("marta")).thenReturn(true);
        when(userService.existsByEmail("iker@example.com")).thenReturn(true);

        start(ExampleMode.LOAD);

        verify(userService, never()).createVerifiedUser(anyString(), anyString(), anyString(), any());
        verifyNoInteractions(projectImporter, avatarService);
        assertThat(loaded).isEmpty();
    }

    @Test
    void addsNothingToAnAccountDeletedOrDeactivatedByItsOwnerOrTheAdministrator() {
        start(ExampleMode.LOAD);
        loaded.keySet().removeIf(key -> key.contains("/"));
        when(userService.getUserById(1L)).thenThrow(new NotFoundException("User not found"));
        iker.deactivate();

        start(ExampleMode.LOAD);

        verify(projectImporter, times(PROJECTS)).create(anyLong(), any());
        verify(avatarService, times(2)).replace(anyLong(), any());
    }

    @Test
    void aProjectThatFailsIsLeftForTheNextStartup() {
        when(projectImporter.create(eq(2L), any())).thenThrow(new InvalidDataException("disabled template"));
        start(ExampleMode.LOAD);
        assertThat(loaded).doesNotContainKey("iker/worker-retries").containsKey("marta/hello-http");

        doReturn(mock(Project.class)).when(projectImporter).create(eq(2L), any());
        start(ExampleMode.LOAD);

        assertThat(loaded).containsKey("iker/worker-retries");
    }

    @Test
    void keepsThePhotoTheOwnerChoseWhileTheStorageWasDown() {
        when(storage.get(anyString())).thenThrow(new StorageUnavailableException(new RuntimeException("down")))
                .thenReturn(Optional.empty());
        start(ExampleMode.LOAD);
        verifyNoInteractions(avatarService);
        marta.setAvatarKey("avatars/1/own.png");

        start(ExampleMode.LOAD);

        verify(avatarService, never()).replace(eq(1L), any());
        verify(avatarService).replace(eq(2L), any());
        assertThat(loaded).containsKeys("marta/avatar", "iker/avatar");
    }

    @Test
    void anUnexpectedImageFailureStopsNeitherTheStartupNorTheOtherAccount() {
        when(avatarService.replace(eq(1L), any())).thenThrow(new NotFoundException("User not found"));

        assertThatCode(() -> start(ExampleMode.LOAD)).doesNotThrowAnyException();

        assertThat(loaded).containsKey("iker/avatar").doesNotContainKey("marta/avatar");
    }

    @Test
    void generatesOnlyTheCoversThatAreMissing() {
        Project project = mock(Project.class);
        when(project.getId()).thenReturn(7L);
        when(project.getCoverScenarioId()).thenReturn(9L);
        when(projectRepository.findAllMissingCoverImage(any())).thenReturn(List.of(project), List.of());

        start(ExampleMode.LOAD);

        verify(coverService).refreshCover(7L, 9L);
    }

    private void start(ExampleMode mode) {
        new ExampleLoader(mode, PASSWORD, new ExampleData(ContractCatalogs.standard()), records, userService,
                accountDeletionService, avatarService, projectImporter, projectRepository, coverService, storage,
                mock(PlatformTransactionManager.class)).run(null);
    }

    private static User user(Long id, String username) {
        User user = new User(username, "hash", username + "@example.com", username, UserRole.USER);
        user.setId(id);
        return user;
    }
}
