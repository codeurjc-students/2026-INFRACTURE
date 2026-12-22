package es.codeurjc.infracture.identity.api;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AccountExecutionControl;
import es.codeurjc.infracture.identity.application.AccountExecutionState;
import es.codeurjc.infracture.identity.application.AdminUserSort;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.AvatarService.Avatar;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.application.UserService.AccountDeactivationResult;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.time.Duration;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/users")
public class AdminUserController {

    private final UserService userService;
    private final UserMapper userMapper;
    private final AvatarService avatarService;
    private final AccountExecutionControl executionControl;
    private final AccountDeletionService accountDeletionService;

    public AdminUserController(UserService userService, UserMapper userMapper, AvatarService avatarService,
            AccountExecutionControl executionControl, AccountDeletionService accountDeletionService) {
        this.userService = userService;
        this.userMapper = userMapper;
        this.avatarService = avatarService;
        this.executionControl = executionControl;
        this.accountDeletionService = accountDeletionService;
    }

    @GetMapping
    public Page<AdminUserDTO> listUsers(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) UserRole role,
            @RequestParam(required = false) Boolean active,
            @RequestParam(defaultValue = "recent") String sort) {
        Page<User> accounts = userService
                .searchAccounts(q, role, active, AdminUserSort.fromValue(sort), PageRequest.of(page, size));
        AccountExecutionState activeExecution = accounts.getContent().stream().anyMatch(user -> !user.isActive())
                ? executionControl.activeExecution().orElse(null)
                : null;
        return accounts.map(user -> userMapper.toAdminDTO(user, activeExecution));
    }

    @GetMapping("/{id}")
    public AdminUserDTO getUser(@PathVariable Long id) {
        User user = userService.getUserById(id);
        return userMapper.toAdminDTO(user, activeFor(user));
    }

    @PatchMapping("/{id}")
    public AdminUserDTO updateUser(@PathVariable Long id, @RequestBody AdminUpdateUserDTO update) {
        if (update == null || update.displayName() == null) {
            throw new InvalidDataException("Display name is required");
        }
        User updated = userService.updateProfile(id, update.displayName(), null, null);
        return userMapper.toAdminDTO(updated, activeFor(updated));
    }

    @DeleteMapping("/{id}/avatar")
    public AdminUserDTO removeAvatar(@PathVariable Long id) {
        User updated = avatarService.remove(id);
        return userMapper.toAdminDTO(updated, activeFor(updated));
    }

    @PostMapping("/{id}/deactivate")
    public AdminUserDTO deactivateUser(@PathVariable Long id) {
        AccountDeactivationResult result = userService.deactivateAccount(id);
        return userMapper.toAdminDTO(result.user(), result.activeExecution());
    }

    @PostMapping("/{id}/reactivate")
    public AdminUserDTO reactivateUser(@PathVariable Long id) {
        return userMapper.toAdminDTO(userService.reactivateAccount(id), null);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void deleteUser(@PathVariable Long id) {
        accountDeletionService.requestAccountDeletion(id);
    }

    @GetMapping("/deletions")
    public List<PendingAccountDeletionDTO> getPendingDeletions() {
        return accountDeletionService.getPendingDeletions().stream()
                .map(userMapper::toPendingDeletionDTO)
                .toList();
    }

    @GetMapping("/{id}/avatar")
    public ResponseEntity<byte[]> getAvatar(@PathVariable Long id,
            @RequestParam(name = "v", required = false) String version) {
        User user = userService.getUserById(id);
        Avatar avatar = avatarService.read(user)
                .orElseThrow(() -> new NotFoundException("The account has no avatar"));
        CacheControl cache = avatar.version().equals(version)
                ? CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable()
                : CacheControl.noCache().cachePrivate();
        return ResponseEntity.ok().cacheControl(cache)
                .contentType(MediaType.parseMediaType(avatar.image().contentType()))
                .body(avatar.image().content());
    }

    private AccountExecutionState activeFor(User user) {
        return user.isActive() ? null : executionControl.activeExecution().orElse(null);
    }
}
