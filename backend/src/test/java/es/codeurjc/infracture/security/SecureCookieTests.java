package es.codeurjc.infracture.security;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.cookie;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.codeurjc.infracture.identity.api.AuthController;
import es.codeurjc.infracture.identity.application.PasswordRecoveryService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.security.jwt.JwtTokenProvider;
import es.codeurjc.infracture.security.jwt.UnauthorizedHandlerJwt;
import es.codeurjc.infracture.security.jwt.UserLoginService;
import jakarta.servlet.http.Cookie;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AuthController.class)
@Import({
        SecurityConfig.class,
        EncoderConfig.class,
        RepositoryUserDetailsService.class,
        JwtTokenProvider.class,
        UnauthorizedHandlerJwt.class,
        UserLoginService.class,
        AuthController.class
})
@TestPropertySource(properties = "infracture.security.secure-cookies=true")
class SecureCookieTests {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @MockitoBean
    private UserRepository users;

    @MockitoBean
    private PasswordRecoveryService passwordRecoveryService;

    @Test
    void marksAuthenticationCookiesSecureOnLoginRefreshAndLogoutWhenEnabled() throws Exception {
        User account = new User("student", passwordEncoder.encode("StrongPassword!2026"),
                "student@example.com", "Student", UserRole.USER);
        account.setId(7L);
        when(users.findByEmailIgnoreCase("student@example.com")).thenReturn(Optional.of(account));
        when(users.findById(7L)).thenReturn(Optional.of(account));

        Cookie csrf = mvc.perform(get("/api/v1/auth/csrf"))
                .andExpect(status().isNoContent())
                .andReturn().getResponse().getCookie("XSRF-TOKEN");

        mvc.perform(post("/api/v1/auth/login")
                .cookie(csrf)
                .header("X-XSRF-TOKEN", csrf.getValue())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"student@example.com\",\"password\":\"StrongPassword!2026\"}"))
                .andExpect(status().isOk())
                .andExpect(cookie().secure("AuthToken", true))
                .andExpect(cookie().httpOnly("AuthToken", true))
                .andExpect(cookie().secure("RefreshToken", true))
                .andExpect(cookie().httpOnly("RefreshToken", true));

        String refreshToken = jwtTokenProvider.generateRefreshToken(AuthenticatedUser.from(account));
        mvc.perform(post("/api/v1/auth/refresh")
                .cookie(csrf, new Cookie("RefreshToken", refreshToken))
                .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isOk())
                .andExpect(cookie().secure("AuthToken", true))
                .andExpect(cookie().httpOnly("AuthToken", true));

        mvc.perform(post("/api/v1/auth/logout")
                .cookie(csrf)
                .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isNoContent())
                .andExpect(cookie().secure("AuthToken", true))
                .andExpect(cookie().maxAge("AuthToken", 0))
                .andExpect(cookie().secure("RefreshToken", true))
                .andExpect(cookie().maxAge("RefreshToken", 0));
    }
}
