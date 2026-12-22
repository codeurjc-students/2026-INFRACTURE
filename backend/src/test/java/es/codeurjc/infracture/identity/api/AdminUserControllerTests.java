package es.codeurjc.infracture.identity.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AccountExecutionControl;
import es.codeurjc.infracture.identity.application.AccountExecutionState;
import es.codeurjc.infracture.identity.application.AdminUserSort;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.PendingAccountDeletion;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mapstruct.factory.Mappers;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;

class AdminUserControllerTests {

    private final UserService userService = mock(UserService.class);
    private final UserMapper userMapper = Mappers.getMapper(UserMapper.class);
    private final AvatarService avatarService = mock(AvatarService.class);
    private final AccountExecutionControl executionControl = mock(AccountExecutionControl.class);
    private final AccountDeletionService accountDeletionService = mock(AccountDeletionService.class);
    private final AdminUserController controller =
            new AdminUserController(userService, userMapper, avatarService, executionControl, accountDeletionService);

    @Test
    void listsUsersWithAdminAvatarUrlAndDefaults() {
        User alice = user(42L, "alice", "Alice", "alice@example.com", UserRole.USER, "avatars/42/v1.png");
        when(userService.searchAccounts(eq("ali"), eq(UserRole.USER), eq(true), eq(AdminUserSort.NAME),
                eq(PageRequest.of(0, 10))))
                .thenReturn(new PageImpl<>(List.of(alice), PageRequest.of(0, 10), 1));

        Page<AdminUserDTO> page = controller.listUsers(0, 10, "ali", UserRole.USER, true, "name");

        assertThat(page.getContent()).hasSize(1);
        AdminUserDTO dto = page.getContent().getFirst();
        assertThat(dto.id()).isEqualTo(42L);
        assertThat(dto.avatarUrl()).isEqualTo("/api/v1/admin/users/42/avatar?v=v1");
        assertThat(dto.activeExecution()).isNull();
    }

    @Test
    void attachesActiveExecutionOnlyToMatchingInactiveAccount() {
        User activeOwner = user(42L, "alice", "Alice", "alice@example.com", UserRole.USER, null);
        User inactiveOwner = user(43L, "bob", "Bob", "bob@example.com", UserRole.USER, null);
        inactiveOwner.deactivate();
        AccountExecutionState bobStopping = new AccountExecutionState(43L, "STOPPING", "ACCOUNT_DEACTIVATED", 1,
                "docker down failed", false);
        when(userService.searchAccounts(eq(null), eq(null), eq(null), eq(AdminUserSort.RECENT),
                eq(PageRequest.of(0, 10))))
                .thenReturn(new PageImpl<>(List.of(activeOwner, inactiveOwner), PageRequest.of(0, 10), 2));
        when(executionControl.activeExecution()).thenReturn(Optional.of(bobStopping));

        Page<AdminUserDTO> page = controller.listUsers(0, 10, null, null, null, "recent");

        assertThat(page.getContent().get(0).activeExecution()).isNull();
        assertThat(page.getContent().get(1).activeExecution())
                .isEqualTo(new AdminActiveExecutionDTO("STOPPING", "ACCOUNT_DEACTIVATED", 1, "docker down failed",
                        false));

        AccountExecutionState aliceRunning = new AccountExecutionState(42L, "RUNNING", null, 0, null, false);
        when(executionControl.activeExecution()).thenReturn(Optional.of(aliceRunning));
        Page<AdminUserDTO> withActiveOwnerRunning = controller.listUsers(0, 10, null, null, null, "recent");
        assertThat(withActiveOwnerRunning.getContent().get(0).activeExecution()).isNull();
        assertThat(withActiveOwnerRunning.getContent().get(1).activeExecution()).isNull();
    }

    @Test
    void deactivatesAndReactivatesUserThroughService() {
        User bob = user(43L, "bob", "Bob", "bob@example.com", UserRole.USER, null);
        bob.deactivate();
        AccountExecutionState stopping = new AccountExecutionState(43L, "RUNNING", "ACCOUNT_DEACTIVATED", 0, null,
                false);
        when(userService.deactivateAccount(43L))
                .thenReturn(new UserService.AccountDeactivationResult(bob, stopping));

        AdminUserDTO deactivated = controller.deactivateUser(43L);
        assertThat(deactivated.active()).isFalse();
        assertThat(deactivated.activeExecution())
                .isEqualTo(new AdminActiveExecutionDTO("RUNNING", "ACCOUNT_DEACTIVATED", 0, null, false));

        User reactivatedUser = user(43L, "bob", "Bob", "bob@example.com", UserRole.USER, null);
        when(userService.reactivateAccount(43L)).thenReturn(reactivatedUser);

        AdminUserDTO reactivated = controller.reactivateUser(43L);
        assertThat(reactivated.active()).isTrue();
        assertThat(reactivated.activeExecution()).isNull();
    }

    @Test
    void updatesOnlyDisplayNameAndPreservesUsername() {
        User updated = user(7L, "bob", "Robert", "bob@example.com", UserRole.USER, null);
        when(userService.updateProfile(7L, "Robert", null, null)).thenReturn(updated);

        AdminUserDTO dto = controller.updateUser(7L, new AdminUpdateUserDTO("Robert"));

        verify(userService).updateProfile(7L, "Robert", null, null);
        assertThat(dto.displayName()).isEqualTo("Robert");
        assertThat(dto.username()).isEqualTo("bob");
        assertThat(dto.avatarUrl()).isNull();
    }

    @Test
    void rejectsMissingDisplayNameOnAdminUpdate() {
        assertThatThrownBy(() -> controller.updateUser(7L, new AdminUpdateUserDTO(null)))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Display name is required");
    }

    @ParameterizedTest
    @ValueSource(strings = { "email", "password", "encodedPassword", "username", "role", "active", "tokenVersion" })
    void rejectsUnexpectedAccountFieldsInAdminUpdateDto(String field) {
        AdminUpdateUserDTO dto = new AdminUpdateUserDTO("Alice");

        assertThatThrownBy(() -> dto.rejectUnknownField(field, "value"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Unexpected account field: " + field);
    }

    @Test
    void parsesAdminUserSortOptionsWithDeterministicTieBreaker() {
        assertThat(AdminUserSort.fromValue(null)).isEqualTo(AdminUserSort.RECENT);
        assertThat(AdminUserSort.fromValue(" ")).isEqualTo(AdminUserSort.RECENT);
        assertThat(AdminUserSort.fromValue("name")).isEqualTo(AdminUserSort.NAME);
        assertThat(AdminUserSort.fromValue("USERNAME")).isEqualTo(AdminUserSort.USERNAME);
        assertThat(AdminUserSort.RECENT.toSort())
                .isEqualTo(Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id")));
        assertThat(AdminUserSort.NAME.toSort())
                .isEqualTo(Sort.by(Sort.Order.asc("displayName").ignoreCase(), Sort.Order.asc("id")));
        assertThat(AdminUserSort.USERNAME.toSort())
                .isEqualTo(Sort.by(Sort.Order.asc("username").ignoreCase(), Sort.Order.asc("id")));
        assertThatThrownBy(() -> AdminUserSort.fromValue("invalid"))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Invalid sort option: invalid");
    }

    @Test
    void propagatesNotFoundWhenFetchingUnknownUser() {
        when(userService.getUserById(999L)).thenThrow(new NotFoundException("User not found"));

        assertThatThrownBy(() -> controller.getUser(999L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");
    }

    @Test
    void requestsAccountDeletionAndListsPendingDeletions() {
        Instant requestedAt = Instant.parse("2026-12-13T10:00:00Z");
        AccountExecutionState stopping = new AccountExecutionState(43L, "STOPPING", "ACCOUNT_DEACTIVATED", 3,
                "volume in use", true);
        when(accountDeletionService.getPendingDeletions()).thenReturn(List.of(
                new PendingAccountDeletion(43L, "bob", "Bob", requestedAt, 2L, "volume in use", stopping),
                new PendingAccountDeletion(44L, "carol", "Carol", requestedAt, 0L, null, null)));

        controller.deleteUser(43L);
        verify(accountDeletionService).requestAccountDeletion(43L);

        List<PendingAccountDeletionDTO> pending = controller.getPendingDeletions();
        assertThat(pending).containsExactly(
                new PendingAccountDeletionDTO(43L, "bob", "Bob", requestedAt, 2L, "volume in use",
                        new AdminActiveExecutionDTO("STOPPING", "ACCOUNT_DEACTIVATED", 3, "volume in use", true)),
                new PendingAccountDeletionDTO(44L, "carol", "Carol", requestedAt, 0L, null, null));
    }

    @Test
    void propagatesSoleAdminConflictOnAccountDeletion() {
        org.mockito.Mockito.doThrow(new ConflictException("The administrator cannot be deactivated or deleted"))
                .when(accountDeletionService).requestAccountDeletion(1L);

        assertThatThrownBy(() -> controller.deleteUser(1L))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");
    }

    private User user(Long id, String username, String displayName, String email, UserRole role, String avatarKey) {
        User user = new User(username, "hash", email, displayName, role);
        user.setId(id);
        user.setAvatarKey(avatarKey);
        return user;
    }
}
