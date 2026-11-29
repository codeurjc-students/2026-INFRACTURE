package es.codeurjc.infracture.identity.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.AdminUserSort;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.util.List;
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
    private final AdminUserController controller = new AdminUserController(userService, userMapper, avatarService);

    @Test
    void listsUsersWithAdminAvatarUrlAndDefaults() {
        User alice = user(42L, "alice", "Alice", "alice@example.com", UserRole.USER, "avatars/42/v1.png");
        when(userService.searchAccounts(eq("ali"), eq(UserRole.USER), eq(true), eq(AdminUserSort.NAME),
                eq(PageRequest.of(0, 10))))
                .thenReturn(new PageImpl<>(List.of(alice), PageRequest.of(0, 10), 1));

        Page<UserDTO> page = controller.listUsers(0, 10, "ali", UserRole.USER, true, "name");

        assertThat(page.getContent()).hasSize(1);
        UserDTO dto = page.getContent().getFirst();
        assertThat(dto.id()).isEqualTo(42L);
        assertThat(dto.avatarUrl()).isEqualTo("/api/v1/admin/users/42/avatar?v=v1");
    }

    @Test
    void updatesOnlyDisplayNameAndPreservesUsername() {
        User updated = user(7L, "bob", "Robert", "bob@example.com", UserRole.USER, null);
        when(userService.updateProfile(7L, "Robert", null)).thenReturn(updated);

        UserDTO dto = controller.updateUser(7L, new AdminUpdateUserDTO("Robert"));

        verify(userService).updateProfile(7L, "Robert", null);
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

    private User user(Long id, String username, String displayName, String email, UserRole role, String avatarKey) {
        User user = new User(username, "hash", email, displayName, role);
        user.setId(id);
        user.setAvatarKey(avatarKey);
        return user;
    }
}
