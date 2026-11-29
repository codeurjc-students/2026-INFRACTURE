package es.codeurjc.infracture.identity.api;

import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.AvatarService.Avatar;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.shared.NotFoundException;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/public/users")
public class PublicUserController {

    private final UserService userService;
    private final UserMapper userMapper;
    private final AvatarService avatarService;

    public PublicUserController(UserService userService, UserMapper userMapper, AvatarService avatarService) {
        this.userService = userService;
        this.userMapper = userMapper;
        this.avatarService = avatarService;
    }

    @GetMapping("/{username}")
    public PublicProfileDTO getPublicProfile(@PathVariable String username) {
        return userMapper.toPublicProfileDTO(userService.getActivePublicUser(username));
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
