package es.codeurjc.infracture.identity.api;

import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.AvatarService.Avatar;
import es.codeurjc.infracture.identity.application.UserFollowService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.security.AuthenticatedUser;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/public/users")
public class PublicUserController {

    private final UserService userService;
    private final UserFollowService userFollowService;
    private final UserMapper userMapper;
    private final AvatarService avatarService;

    public PublicUserController(UserService userService, UserFollowService userFollowService, UserMapper userMapper,
            AvatarService avatarService) {
        this.userService = userService;
        this.userFollowService = userFollowService;
        this.userMapper = userMapper;
        this.avatarService = avatarService;
    }

    @GetMapping("/{username}")
    public PublicProfileDTO getPublicProfile(@PathVariable String username) {
        User user = userService.getActivePublicUser(username);
        return userMapper.toPublicProfileDTO(user, userFollowService.getCounts(user.getId()));
    }

    @GetMapping("/{username}/followers")
    public Page<FollowProfileDTO> getFollowers(
            @PathVariable String username,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @AuthenticationPrincipal AuthenticatedUser viewer) {
        Long viewerId = viewer == null ? null : viewer.getId();
        return userFollowService.getFollowers(username, viewerId, PageRequest.of(page, size))
                .map(userMapper::toFollowProfileDTO);
    }

    @GetMapping("/{username}/following")
    public Page<FollowProfileDTO> getFollowing(
            @PathVariable String username,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @AuthenticationPrincipal AuthenticatedUser viewer) {
        Long viewerId = viewer == null ? null : viewer.getId();
        return userFollowService.getFollowing(username, viewerId, PageRequest.of(page, size))
                .map(userMapper::toFollowProfileDTO);
    }

    // Revalidate on every read so avatar removal or account deactivation takes effect immediately.
    @GetMapping("/{username}/avatar")
    public ResponseEntity<byte[]> getPublicAvatar(@PathVariable String username) {
        Avatar avatar = avatarService.read(userService.getActivePublicUser(username))
                .orElseThrow(() -> new NotFoundException("Avatar not found"));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noCache().cachePrivate())
                .contentType(MediaType.parseMediaType(avatar.image().contentType()))
                .body(avatar.image().content());
    }
}
