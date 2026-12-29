package es.codeurjc.infracture.identity.api;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.cookie;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.EmailChangeService;
import es.codeurjc.infracture.identity.application.EmailChangeService.EmailChangeStatus;
import es.codeurjc.infracture.identity.application.EmailVerificationService;
import es.codeurjc.infracture.identity.application.EmailVerificationService.EmailVerificationStatus;
import es.codeurjc.infracture.identity.application.InvalidVerificationCodeException;
import es.codeurjc.infracture.identity.application.PasswordPolicyException;
import es.codeurjc.infracture.identity.application.UserAlreadyExistsException;
import es.codeurjc.infracture.identity.application.UserFollowService;
import es.codeurjc.infracture.identity.application.UserFollowState;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.application.VerificationRateLimitException;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.security.AuthenticatedUser;
import es.codeurjc.infracture.security.EncoderConfig;
import es.codeurjc.infracture.security.RepositoryUserDetailsService;
import es.codeurjc.infracture.security.SecurityConfig;
import es.codeurjc.infracture.security.jwt.JwtTokenProvider;
import es.codeurjc.infracture.security.jwt.UnauthorizedHandlerJwt;
import es.codeurjc.infracture.security.jwt.UserLoginService;
import es.codeurjc.infracture.shared.InvalidDataException;
import jakarta.servlet.http.Cookie;
import jakarta.validation.ConstraintViolationException;
import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@WebMvcTest(UserController.class)
@Import({ SecurityConfig.class, EncoderConfig.class, JwtTokenProvider.class,
        UnauthorizedHandlerJwt.class, UserMapperImpl.class, RepositoryUserDetailsService.class,
        UserLoginService.class })
class UserControllerTests {

    private static final String REGISTRATION = """
            {"username":"alice","displayName":"Alice","email":"alice@example.com",
             "password":"A secure passphrase 2026!"}
            """;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @MockitoBean
    private UserService userService;

    @MockitoBean
    private UserRepository users;

    @MockitoBean
    private AvatarService avatarService;

    @MockitoBean
    private AccountDeletionService accountDeletionService;

    @MockitoBean
    private EmailVerificationService emailVerificationService;

    @MockitoBean
    private EmailChangeService emailChangeService;

    @MockitoBean
    private UserFollowService userFollowService;

    @Test
    void returnsCurrentAccountUsingAuthenticatedEmail() throws Exception {
        User account = new User("alice", "stored-password-hash", "ALICE@EXAMPLE.COM", "Alice", UserRole.USER);
        account.setId(7L);
        account.setAvatarKey("avatars/7/0b5e2c1a.png");
        var authenticated = AuthenticatedUser.from(account);
        when(users.findById(7L)).thenReturn(Optional.of(account));
        when(userService.getUserByEmail(account.getEmail())).thenReturn(account);

        mvc.perform(get("/api/v1/users/me")
                .cookie(new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(authenticated))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(7))
                .andExpect(jsonPath("$.username").value("alice"))
                .andExpect(jsonPath("$.email").value("ALICE@EXAMPLE.COM"))
                .andExpect(jsonPath("$.emailVerified").value(false))
                .andExpect(jsonPath("$.followListsPublic").value(false))
                .andExpect(jsonPath("$.encodedPassword").doesNotExist())
                .andExpect(jsonPath("$.avatarUrl").value("/api/v1/users/me/avatar?v=0b5e2c1a"))
                .andExpect(jsonPath("$.avatarKey").doesNotExist());

        verify(userService).getUserByEmail(account.getEmail());
    }

    @Test
    void changesTheCredentialOfTheSignedInAccountAndRenewsItsCookiesWithoutSecrets() throws Exception {
        User account = signedInAccount();
        when(userService.changePassword(7L, "current secret", "new secret")).thenReturn(account);

        mvc.perform(put("/api/v1/users/me/password").with(csrf())
                .cookie(new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(AuthenticatedUser.from(account))))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"currentPassword\":\"current secret\",\"newPassword\":\"new secret\"}"))
                .andExpect(status().isOk())
                .andExpect(cookie().httpOnly("AuthToken", true))
                .andExpect(cookie().httpOnly("RefreshToken", true))
                .andExpect(jsonPath("$.encodedPassword").doesNotExist())
                .andExpect(jsonPath("$.tokenVersion").doesNotExist())
                .andExpect(content().string(not(containsString("stored-password-hash"))));
    }

    // A 401 would make the web client try to renew a session that is fine.
    @Test
    void reportsAWrongCurrentPasswordWithoutAnAuthenticationError() throws Exception {
        User account = signedInAccount();
        when(emailChangeService.requestChange(7L, "new@example.com", "wrong"))
                .thenThrow(new InvalidDataException("Current password is incorrect"));

        mvc.perform(post("/api/v1/users/me/email-change").with(csrf())
                .cookie(new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(AuthenticatedUser.from(account))))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"new@example.com\",\"currentPassword\":\"wrong\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Current password is incorrect"))
                .andExpect(cookie().doesNotExist("AuthToken"));
    }

    @Test
    void exposesEmailChangeLifecycleEndpointsAndRemovesDirectPutEmail() throws Exception {
        User account = signedInAccount();
        Cookie auth = new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(AuthenticatedUser.from(account)));
        Instant until = Instant.parse("2026-12-28T15:01:00Z");

        when(emailChangeService.getStatus(7L))
                .thenReturn(new EmailChangeStatus("new@example.com", true, until, null, 55L, 0L));
        mvc.perform(get("/api/v1/users/me/email-change").cookie(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pendingEmail").value("new@example.com"))
                .andExpect(jsonPath("$.codePending").value(true))
                .andExpect(jsonPath("$.resendAfterSeconds").value(55));

        when(emailChangeService.requestChange(7L, "new@example.com", "secret"))
                .thenReturn(new EmailChangeStatus("new@example.com", true, until, null, 60L, 0L));
        mvc.perform(post("/api/v1/users/me/email-change").with(csrf()).cookie(auth)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"new@example.com\",\"currentPassword\":\"secret\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pendingEmail").value("new@example.com"));

        when(emailChangeService.resendCode(7L))
                .thenReturn(new EmailChangeStatus("new@example.com", true, until, null, 60L, 0L));
        mvc.perform(post("/api/v1/users/me/email-change/code").with(csrf()).cookie(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.codePending").value(true));

        User updated = new User("alice", "stored-password-hash", "new@example.com", "Alice", UserRole.USER);
        updated.setId(7L);
        updated.markEmailVerified(until);
        updated.revokeSessions();
        when(emailChangeService.confirmChange(7L, "123456")).thenReturn(updated);
        mvc.perform(post("/api/v1/users/me/email-change/confirm").with(csrf()).cookie(auth)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"123456\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("new@example.com"))
                .andExpect(jsonPath("$.emailVerified").value(true))
                .andExpect(cookie().httpOnly("AuthToken", true))
                .andExpect(cookie().httpOnly("RefreshToken", true));

        mvc.perform(delete("/api/v1/users/me/email-change").with(csrf()).cookie(auth))
                .andExpect(status().isNoContent());
        verify(emailChangeService).cancelChange(7L);

        // The legacy direct PUT /api/v1/users/me/email endpoint no longer exists.
        mvc.perform(put("/api/v1/users/me/email").with(csrf()).cookie(auth)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"bypass@example.com\",\"currentPassword\":\"secret\"}"))
                .andExpect(status().isNotFound());
    }

    private User signedInAccount() {
        User account = new User("alice", "stored-password-hash", "alice@example.com", "Alice", UserRole.USER);
        account.setId(7L);
        when(users.findById(7L)).thenReturn(Optional.of(account));
        return account;
    }

    @Test
    void rejectsIdentityRequestsWithoutAuthentication() throws Exception {
        mvc.perform(get("/api/v1/users/me"))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(userService);
    }

    @Test
    void registersWithoutAuthenticationAndReturnsAccountWithoutPassword() throws Exception {
        Instant createdAt = Instant.parse("2026-10-17T10:00:00Z");
        when(userService.registerUser(anyString(), anyString(), anyString(), anyString())).thenAnswer(invocation -> {
            User user = new User(invocation.getArgument(0), "stored-password-hash", invocation.getArgument(2),
                    invocation.getArgument(1), UserRole.USER);
            user.setId(1L);
            ReflectionTestUtils.setField(user, "createdAt", createdAt);
            ReflectionTestUtils.setField(user, "updatedAt", createdAt);
            return user;
        });

        mvc.perform(registrationRequest())
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "http://localhost/api/v1/public/users/alice"))
                .andExpect(jsonPath("$.id").value(1))
                .andExpect(jsonPath("$.username").value("alice"))
                .andExpect(jsonPath("$.displayName").value("Alice"))
                .andExpect(jsonPath("$.email").value("alice@example.com"))
                .andExpect(jsonPath("$.role").value("USER"))
                .andExpect(jsonPath("$.active").value(true))
                .andExpect(jsonPath("$.createdAt").value(createdAt.toString()))
                .andExpect(jsonPath("$.updatedAt").value(createdAt.toString()))
                .andExpect(jsonPath("$.password").doesNotExist())
                .andExpect(jsonPath("$.encodedPassword").doesNotExist());
    }

    @ParameterizedTest
    @MethodSource("registrationFailures")
    void translatesExpectedRegistrationFailures(RuntimeException failure, int expectedStatus) throws Exception {
        when(userService.registerUser(anyString(), anyString(), anyString(), anyString())).thenThrow(failure);

        mvc.perform(registrationRequest())
                .andExpect(status().is(expectedStatus))
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(expectedStatus))
                .andExpect(jsonPath("$.detail").value(failure.getMessage()));
    }

    static Stream<Arguments> registrationFailures() {
        return Stream.of(
                Arguments.of(new ConstraintViolationException("Email must be valid", Set.of()), 400),
                Arguments.of(new PasswordPolicyException("Password is required"), 400),
                Arguments.of(new UserAlreadyExistsException("Username is already in use"), 409));
    }

    @Test
    void rejectsRegistrationWithoutCsrfBeforeCallingService() throws Exception {
        mvc.perform(post("/api/v1/users")
                .contentType(MediaType.APPLICATION_JSON).content(REGISTRATION))
                .andExpect(status().isForbidden());

        verifyNoInteractions(userService);
    }

    @Test
    void hidesUnexpectedFailuresBehindGenericProblemDetail() throws Exception {
        when(userService.registerUser(anyString(), anyString(), anyString(), anyString()))
                .thenThrow(new DataAccessResourceFailureException("Database unavailable"));

        mvc.perform(registrationRequest())
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(500))
                .andExpect(jsonPath("$.detail").value("An unexpected error occurred."))
                .andExpect(content().string(not(containsString("Database unavailable"))));
    }

    @Test
    void deletesOwnAccountReturningAcceptedAndClearingSessionCookies() throws Exception {
        User account = new User("alice", "stored-password-hash", "alice@example.com", "Alice", UserRole.USER);
        account.setId(7L);
        var authenticated = AuthenticatedUser.from(account);
        when(users.findById(7L)).thenReturn(Optional.of(account));

        mvc.perform(delete("/api/v1/users/me").with(csrf())
                .cookie(new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(authenticated)))
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"currentPassword":"A secure passphrase 2026!"}
                        """))
                .andExpect(status().isAccepted())
                .andExpect(content().string(""))
                .andExpect(cookie().maxAge("AuthToken", 0))
                .andExpect(cookie().maxAge("RefreshToken", 0));

        verify(accountDeletionService).requestOwnAccountDeletion(7L, "A secure passphrase 2026!");
    }

    @Test
    void returnsEmailVerificationStatusAndMapsErrorsForVerificationEndpoints() throws Exception {
        User account = new User("alice", "stored-password-hash", "alice@example.com", "Alice", UserRole.USER);
        account.setId(7L);
        var authenticated = AuthenticatedUser.from(account);
        Cookie auth = new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(authenticated));
        when(users.findById(7L)).thenReturn(Optional.of(account));
        Instant until = Instant.parse("2026-12-27T12:01:00Z");

        when(emailVerificationService.getStatus(7L))
                .thenReturn(new EmailVerificationStatus(false, true, until, null, 45L, 0L));
        mvc.perform(get("/api/v1/users/me/email-verification").cookie(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.emailVerified").value(false))
                .andExpect(jsonPath("$.codePending").value(true))
                .andExpect(jsonPath("$.resendAfterSeconds").value(45));

        when(emailVerificationService.requestCode(7L))
                .thenThrow(new VerificationRateLimitException(
                        "Please wait before requesting a new code.", until, until.minusSeconds(30)));
        Cookie csrfCookie = fetchCsrfCookie();
        mvc.perform(post("/api/v1/users/me/email-verification/code")
                .cookie(auth, csrfCookie).header("X-XSRF-TOKEN", csrfCookie.getValue()))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "30"))
                .andExpect(jsonPath("$.retryAfterSeconds").value(30));

        when(emailVerificationService.verifyEmail(7L, "000000"))
                .thenThrow(new InvalidVerificationCodeException());
        mvc.perform(post("/api/v1/users/me/email-verification/verify")
                .cookie(auth, csrfCookie).header("X-XSRF-TOKEN", csrfCookie.getValue())
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"code":"000000"}
                        """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("The code is invalid or has expired."));

        when(emailVerificationService.verifyEmail(7L, "123456"))
                .thenThrow(new ConflictException("Email is already verified"));
        mvc.perform(post("/api/v1/users/me/email-verification/verify")
                .cookie(auth, csrfCookie).header("X-XSRF-TOKEN", csrfCookie.getValue())
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"code":"123456"}
                        """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Email is already verified"));
    }

    @Test
    void enforcesAuthenticationAndCsrfOnFollowEndpointsAndMapsResponses() throws Exception {
        User account = signedInAccount();
        Cookie auth = new Cookie("AuthToken", jwtTokenProvider.generateAccessToken(AuthenticatedUser.from(account)));

        mvc.perform(get("/api/v1/users/marta/follow")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/users/marta/follow").cookie(auth)).andExpect(status().isForbidden());
        mvc.perform(delete("/api/v1/users/marta/follow").cookie(auth)).andExpect(status().isForbidden());

        when(userFollowService.getFollow(7L, "marta")).thenReturn(new UserFollowState(4L, true));
        mvc.perform(get("/api/v1/users/marta/follow").cookie(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.followersCount").value(4))
                .andExpect(jsonPath("$.following").value(true));

        when(userFollowService.follow(7L, "marta")).thenReturn(new UserFollowState(5L, true));
        mvc.perform(put("/api/v1/users/marta/follow").with(csrf()).cookie(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.followersCount").value(5))
                .andExpect(jsonPath("$.following").value(true));

        when(userFollowService.unfollow(7L, "marta")).thenReturn(new UserFollowState(4L, false));
        mvc.perform(delete("/api/v1/users/marta/follow").with(csrf()).cookie(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.followersCount").value(4))
                .andExpect(jsonPath("$.following").value(false));
    }

    private Cookie fetchCsrfCookie() throws Exception {
        return mvc.perform(get("/api/v1/component-templates"))
                .andExpect(cookie().exists("XSRF-TOKEN"))
                .andReturn().getResponse().getCookie("XSRF-TOKEN");
    }

    private MockHttpServletRequestBuilder registrationRequest() throws Exception {
        Cookie token = fetchCsrfCookie();

        return post("/api/v1/users").cookie(token).header("X-XSRF-TOKEN", token.getValue())
                .contentType(MediaType.APPLICATION_JSON).content(REGISTRATION);
    }
}
