package es.codeurjc.infracture.identity.api;

import static org.springframework.web.servlet.support.ServletUriComponentsBuilder.fromCurrentContextPath;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.AvatarService.Avatar;
import es.codeurjc.infracture.identity.application.EmailChangeService;
import es.codeurjc.infracture.identity.application.EmailVerificationService;
import es.codeurjc.infracture.identity.application.UserFollowService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.security.AuthenticatedUser;
import es.codeurjc.infracture.security.jwt.UserLoginService;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import java.security.Principal;
import java.time.Duration;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/users")
public class UserController {

    private final UserService userService;
    private final UserMapper userMapper;
    private final UserLoginService userLoginService;
    private final AvatarService avatarService;
    private final AccountDeletionService accountDeletionService;
    private final EmailVerificationService emailVerificationService;
    private final EmailChangeService emailChangeService;
    private final UserFollowService userFollowService;

    public UserController(UserService userService, UserMapper userMapper, UserLoginService userLoginService,
            AvatarService avatarService, AccountDeletionService accountDeletionService,
            EmailVerificationService emailVerificationService, EmailChangeService emailChangeService,
            UserFollowService userFollowService) {
        this.userService = userService;
        this.userMapper = userMapper;
        this.userLoginService = userLoginService;
        this.avatarService = avatarService;
        this.accountDeletionService = accountDeletionService;
        this.emailVerificationService = emailVerificationService;
        this.emailChangeService = emailChangeService;
        this.userFollowService = userFollowService;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ResponseEntity<UserDTO> registerUser(@RequestBody RegisterUserDTO userDTO) {
        User registeredUser = userService.registerUser(userDTO.username(), userDTO.displayName(),
                userDTO.email(), userDTO.password());
        URI location = fromCurrentContextPath()
                .path("/api/v1/public/users/{username}")
                .buildAndExpand(registeredUser.getUsername())
                .toUri();

        return ResponseEntity.created(location).body(userMapper.toDTO(registeredUser));
    }

    @GetMapping("/me")
    public UserDTO getUserLogged(Principal principal) {
        User user = userService.getUserByEmail(principal.getName());
        return userMapper.toDTO(user);
    }

    @PatchMapping("/me")
    public UserDTO updateProfile(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestBody UpdateProfileDTO profile) {
        return userMapper.toDTO(userService.updateProfile(principal.getId(), profile.displayName(),
                profile.username(), profile.bio(), profile.followListsPublic()));
    }

    @GetMapping("/{username}/follow")
    public UserFollowDTO getFollow(@AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable String username) {
        return userMapper.toFollowDTO(userFollowService.getFollow(principal.getId(), username));
    }

    @PutMapping("/{username}/follow")
    public UserFollowDTO follow(@AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable String username) {
        return userMapper.toFollowDTO(userFollowService.follow(principal.getId(), username));
    }

    @DeleteMapping("/{username}/follow")
    public UserFollowDTO unfollow(@AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable String username) {
        return userMapper.toFollowDTO(userFollowService.unfollow(principal.getId(), username));
    }

    @GetMapping("/me/email-change")
    public EmailChangeStatusDTO getEmailChangeStatus(@AuthenticationPrincipal AuthenticatedUser principal) {
        return userMapper.toEmailChangeStatusDTO(emailChangeService.getStatus(principal.getId()));
    }

    @PostMapping("/me/email-change")
    public EmailChangeStatusDTO requestEmailChange(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestBody ChangeEmailDTO change) {
        return userMapper.toEmailChangeStatusDTO(
                emailChangeService.requestChange(principal.getId(), change.email(), change.currentPassword()));
    }

    @PostMapping("/me/email-change/code")
    public EmailChangeStatusDTO resendEmailChangeCode(@AuthenticationPrincipal AuthenticatedUser principal) {
        return userMapper.toEmailChangeStatusDTO(emailChangeService.resendCode(principal.getId()));
    }

    // Confirming ends every other session; this one continues with the new cookies.
    @PostMapping("/me/email-change/confirm")
    public UserDTO confirmEmailChange(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestBody(required = false) VerifyEmailCodeDTO body, HttpServletResponse response) {
        User user = emailChangeService.confirmChange(principal.getId(), body == null ? null : body.code());
        userLoginService.issueSession(response, AuthenticatedUser.from(user));
        return userMapper.toDTO(user);
    }

    @DeleteMapping("/me/email-change")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void cancelEmailChange(@AuthenticationPrincipal AuthenticatedUser principal) {
        emailChangeService.cancelChange(principal.getId());
    }

    @PutMapping("/me/password")
    public UserDTO changePassword(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestBody ChangePasswordDTO change, HttpServletResponse response) {
        User user = userService.changePassword(principal.getId(), change.currentPassword(), change.newPassword());
        userLoginService.issueSession(response, AuthenticatedUser.from(user));
        return userMapper.toDTO(user);
    }

    @GetMapping("/me/email-verification")
    public EmailVerificationStatusDTO getEmailVerificationStatus(
            @AuthenticationPrincipal AuthenticatedUser principal) {
        return userMapper.toEmailVerificationStatusDTO(emailVerificationService.getStatus(principal.getId()));
    }

    @PostMapping("/me/email-verification/code")
    public EmailVerificationStatusDTO requestEmailVerificationCode(
            @AuthenticationPrincipal AuthenticatedUser principal) {
        return userMapper.toEmailVerificationStatusDTO(emailVerificationService.requestCode(principal.getId()));
    }

    @PostMapping("/me/email-verification/verify")
    public UserDTO verifyEmail(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestBody(required = false) VerifyEmailCodeDTO body) {
        User verified = emailVerificationService.verifyEmail(principal.getId(), body == null ? null : body.code());
        return userMapper.toDTO(verified);
    }

    @DeleteMapping("/me")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void deleteOwnAccount(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestBody DeleteAccountDTO deletion, HttpServletResponse response) {
        accountDeletionService.requestOwnAccountDeletion(principal.getId(),
                deletion == null ? null : deletion.currentPassword());
        userLoginService.logout(response);
    }

    @PutMapping(path = "/me/avatar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public UserDTO replaceAvatar(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestParam("file") MultipartFile file) throws IOException {
        return userMapper.toDTO(avatarService.replace(principal.getId(), file.getBytes()));
    }

    @DeleteMapping("/me/avatar")
    public UserDTO removeAvatar(@AuthenticationPrincipal AuthenticatedUser principal) {
        return userMapper.toDTO(avatarService.remove(principal.getId()));
    }

    // The avatarUrl of UserDTO carries the image version: a request for the current version never changes,
    // so the browser may keep it; any other request is checked again.
    @GetMapping("/me/avatar")
    public ResponseEntity<byte[]> getAvatar(@AuthenticationPrincipal AuthenticatedUser principal,
            @RequestParam(name = "v", required = false) String version) {
        Avatar avatar = avatarService.read(principal.getId())
                .orElseThrow(() -> new NotFoundException("The account has no avatar"));
        CacheControl cache = avatar.version().equals(version)
                ? CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable()
                : CacheControl.noCache().cachePrivate();
        return ResponseEntity.ok().cacheControl(cache)
                .contentType(MediaType.parseMediaType(avatar.image().contentType()))
                .body(avatar.image().content());
    }
}
