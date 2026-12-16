package es.codeurjc.infracture.shared.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.forwardedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.security.AuthenticatedUser;
import es.codeurjc.infracture.security.EncoderConfig;
import es.codeurjc.infracture.security.RepositoryUserDetailsService;
import es.codeurjc.infracture.security.SecurityConfig;
import es.codeurjc.infracture.security.jwt.JwtTokenProvider;
import es.codeurjc.infracture.security.jwt.UnauthorizedHandlerJwt;
import jakarta.servlet.http.Cookie;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@WebMvcTest(SpaWebConfigTests.TestApiController.class)
@Import({
        SecurityConfig.class,
        EncoderConfig.class,
        RepositoryUserDetailsService.class,
        JwtTokenProvider.class,
        UnauthorizedHandlerJwt.class,
        ApiExceptionHandler.class,
        SpaWebConfig.class,
        SpaWebConfigTests.TestApiController.class
})
class SpaWebConfigTests {

    @TempDir
    static Path staticDir;

    @BeforeAll
    static void createStaticFixture() throws IOException {
        Files.writeString(staticDir.resolve("index.html"), "<!doctype html><div id=\"root\">infracture-spa</div>");
        Path assetsDir = Files.createDirectories(staticDir.resolve("assets"));
        Files.writeString(assetsDir.resolve("app.js"), "console.log('infracture');");
    }

    @DynamicPropertySource
    static void registerStaticLocation(DynamicPropertyRegistry registry) {
        registry.add("spring.web.resources.static-locations", () -> staticDir.toUri().toString());
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @MockitoBean
    private UserRepository users;

    @Test
    void forwardsRootToSpaIndexWithoutAuthentication() throws Exception {
        mvc.perform(get("/"))
                .andExpect(status().isOk())
                .andExpect(forwardedUrl("index.html"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "/index.html",
            "/discover",
            "/projects/42/scenarios/7",
            "/users/marta_ruiz",
            "/unknown-client-page"
    })
    void servesSpaIndexForDeepRoutesWithoutAuthentication(String route) throws Exception {
        mvc.perform(get(route))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(containsString("infracture-spa")))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-cache")));
    }

    @Test
    void keepsNonHealthActuatorPathsProtected() throws Exception {
        mvc.perform(get("/actuator/env"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @Test
    void servesExistingStaticAssetsWithImmutableCacheControl() throws Exception {
        mvc.perform(get("/assets/app.js"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("console.log('infracture')")))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("immutable")));
    }

    @ParameterizedTest
    @ValueSource(strings = { "/assets/missing.js", "/favicon.ico" })
    void returnsNotFoundForMissingStaticAssetInsteadOfSpaHtml(String path) throws Exception {
        mvc.perform(get(path))
                .andExpect(status().isNotFound())
                .andExpect(content().string(not(containsString("infracture-spa"))));
    }

    @Test
    void permitsHeadRequestsOnFrontendRoutes() throws Exception {
        mvc.perform(head("/discover"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-cache")));
    }

    @Test
    void identifiesReservedBackendPathsAccurately() {
        assertThat(SpaWebConfig.isReservedBackendPath(null)).isFalse();
        assertThat(SpaWebConfig.isReservedBackendPath("")).isFalse();
        assertThat(SpaWebConfig.isReservedBackendPath("/discover")).isFalse();
        assertThat(SpaWebConfig.isReservedBackendPath("/api")).isTrue();
        assertThat(SpaWebConfig.isReservedBackendPath("/api/v1/projects")).isTrue();
        assertThat(SpaWebConfig.isReservedBackendPath("/actuator/health")).isTrue();
        assertThat(SpaWebConfig.isReservedBackendPath("/v3/api-docs")).isTrue();
        assertThat(SpaWebConfig.isReservedBackendPath("/swagger-ui.html")).isTrue();
        assertThat(SpaWebConfig.isReservedBackendPath("/swagger-ui/index.html")).isTrue();
        assertThat(SpaWebConfig.isReservedBackendPath("/error")).isTrue();
    }

    @Test
    void neverReturnsSpaHtmlForUnknownApiRoutes() throws Exception {
        mvc.perform(get("/api/v1/does-not-exist"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(content().string(not(containsString("infracture-spa"))));

        User account = new User("student", "hash", "student@example.com", "Student", UserRole.USER);
        account.setId(7L);
        when(users.findById(7L)).thenReturn(Optional.of(account));
        String token = jwtTokenProvider.generateAccessToken(AuthenticatedUser.from(account));

        mvc.perform(get("/api/v1/does-not-exist").cookie(new Cookie("AuthToken", token)))
                .andExpect(status().isNotFound())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("The requested resource does not exist."))
                .andExpect(content().string(not(containsString("infracture-spa"))));
    }

    @Test
    void keepsKnownApiEndpointsAndRejectsUnauthenticatedWritesToSpaPaths() throws Exception {
        mvc.perform(get("/api/v1/component-templates"))
                .andExpect(status().isOk())
                .andExpect(content().string("catalogue"));

        mvc.perform(post("/discover"))
                .andExpect(status().isForbidden());
    }

    @Test
    void propagatesSessionLookupFailuresOnApiRoutesWithoutBreakingSpaRoutes() throws Exception {
        User account = new User("student", "hash", "student@example.com", "Student", UserRole.USER);
        account.setId(9L);
        String token = jwtTokenProvider.generateAccessToken(AuthenticatedUser.from(account));
        when(users.findById(9L)).thenThrow(new IllegalStateException("database unavailable"));

        mvc.perform(get("/projects").cookie(new Cookie("AuthToken", token)))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(containsString("infracture-spa")));

        assertThatThrownBy(() -> mvc.perform(get("/api/v1/component-templates").cookie(new Cookie("AuthToken", token))))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("database unavailable");
    }

    @Test
    void doesNotAllowPercentEncodedApiPathsToBypassAuthentication() throws Exception {
        mvc.perform(get(URI.create("/%61pi/v1/secret")))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @RestController
    static class TestApiController {

        @GetMapping("/api/v1/component-templates")
        String catalogue() {
            return "catalogue";
        }

        @GetMapping("/api/v1/secret")
        String secret() {
            return "secret";
        }
    }
}
