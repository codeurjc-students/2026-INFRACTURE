package es.codeurjc.infracture.identity.api;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import es.codeurjc.infracture.identity.application.PasswordRecoveryService;
import es.codeurjc.infracture.security.jwt.AuthResponse;
import es.codeurjc.infracture.security.jwt.LoginRequest;
import es.codeurjc.infracture.security.jwt.UserLoginService;
import jakarta.servlet.http.HttpServletResponse;

@RestController
@RequestMapping("/api/v1/auth/")
public class AuthController {

    private final UserLoginService userLoginService;
    private final PasswordRecoveryService passwordRecoveryService;

    public AuthController(UserLoginService userLoginService, PasswordRecoveryService passwordRecoveryService) {
        this.userLoginService = userLoginService;
        this.passwordRecoveryService = passwordRecoveryService;
    }

    @PostMapping("/login")
    public ResponseEntity<AuthResponse> login(
            @RequestBody LoginRequest loginRequest,
            HttpServletResponse response) {
        return userLoginService.login(response, loginRequest);
    }

    @PostMapping("/refresh")
    public ResponseEntity<AuthResponse> refresh(
            @CookieValue(name = "RefreshToken", required = false) String refreshToken,
            HttpServletResponse response) {
        return userLoginService.refresh(response, refreshToken);
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(HttpServletResponse response) {
        userLoginService.logout(response);
    }

    @GetMapping("/csrf")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void csrf() {
    }

    @PostMapping("/password-recovery/code")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public PasswordRecoveryCodeResponseDTO requestPasswordRecoveryCode(
            @RequestBody(required = false) RequestPasswordRecoveryDTO body) {
        long resendAfterSeconds = passwordRecoveryService.requestCode(body == null ? null : body.email());
        return new PasswordRecoveryCodeResponseDTO(resendAfterSeconds);
    }

    @PostMapping("/password-recovery/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void resetPassword(@RequestBody(required = false) ResetPasswordDTO body) {
        passwordRecoveryService.resetPassword(
                body == null ? null : body.email(),
                body == null ? null : body.code(),
                body == null ? null : body.newPassword());
    }

}
