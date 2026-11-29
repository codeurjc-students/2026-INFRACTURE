package es.codeurjc.infracture.identity.api;

import es.codeurjc.infracture.identity.application.AdminUserSort;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.AvatarService.Avatar;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.time.Duration;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/users")
public class AdminUserController {

    private final UserService userService;
    private final UserMapper userMapper;
    private final AvatarService avatarService;

    public AdminUserController(UserService userService, UserMapper userMapper, AvatarService avatarService) {
        this.userService = userService;
        this.userMapper = userMapper;
        this.avatarService = avatarService;
    }

    @GetMapping
    public Page<UserDTO> listUsers(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) UserRole role,
            @RequestParam(required = false) Boolean active,
            @RequestParam(defaultValue = "recent") String sort) {
        return userService
                .searchAccounts(q, role, active, AdminUserSort.fromValue(sort), PageRequest.of(page, size))
                .map(userMapper::toAdminDTO);
    }

    @GetMapping("/{id}")
    public UserDTO getUser(@PathVariable Long id) {
        return userMapper.toAdminDTO(userService.getUserById(id));
    }

    @PatchMapping("/{id}")
    public UserDTO updateUser(@PathVariable Long id, @RequestBody AdminUpdateUserDTO update) {
        if (update == null || update.displayName() == null) {
            throw new InvalidDataException("Display name is required");
        }
        return userMapper.toAdminDTO(userService.updateProfile(id, update.displayName(), null));
    }

    @DeleteMapping("/{id}/avatar")
    public UserDTO removeAvatar(@PathVariable Long id) {
        return userMapper.toAdminDTO(avatarService.remove(id));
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
}
