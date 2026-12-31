package es.codeurjc.infracture.security;

import es.codeurjc.infracture.security.jwt.JwtRequestFilter;
import es.codeurjc.infracture.security.jwt.JwtTokenProvider;
import es.codeurjc.infracture.security.jwt.UnauthorizedHandlerJwt;
import es.codeurjc.infracture.shared.api.SpaWebConfig;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.authentication.session.NullAuthenticatedSessionStrategy;
import org.springframework.web.servlet.HandlerExceptionResolver;

@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    public Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    public AuthenticationManager authenticationManager(AuthenticationConfiguration configuration) throws Exception {
        return configuration.getAuthenticationManager();
    }

    @Bean
    public DaoAuthenticationProvider authenticationProvider(
            UserDetailsService userDetailsService, PasswordEncoder passwordEncoder) {
        DaoAuthenticationProvider provider = new DaoAuthenticationProvider(userDetailsService);
        provider.setPasswordEncoder(passwordEncoder);
        return provider;
    }

    @Bean
    public SecurityFilterChain apiFilterChain(
            HttpSecurity http,
            DaoAuthenticationProvider authenticationProvider,
            RepositoryUserDetailsService userDetailsService,
            JwtTokenProvider jwtTokenProvider,
            UnauthorizedHandlerJwt unauthorizedHandlerJwt,
            @Qualifier("handlerExceptionResolver") HandlerExceptionResolver resolver) throws Exception {

        http.authenticationProvider(authenticationProvider)
                .exceptionHandling(handling -> handling
                        .authenticationEntryPoint(unauthorizedHandlerJwt)
                        .accessDeniedHandler((request, response, exception) -> resolver.resolveException(request,
                                response, null, exception)))
                .authorizeHttpRequests(authorize -> authorize
                        // The request that started an error page or an event stream was already authorized.
                        // The stateless session cannot authenticate the later async dispatch on its own.
                        .dispatcherTypeMatchers(DispatcherType.ERROR, DispatcherType.ASYNC)
                        .permitAll()
                        .requestMatchers(HttpMethod.GET, "/v3/api-docs", "/v3/api-docs/**", "/v3/api-docs.yaml",
                                "/swagger-ui.html", "/swagger-ui/**")
                        .permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/health/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/component-templates", "/api/v1/component-contracts")
                        .permitAll()
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/public/projects",
                                "/api/v1/public/projects/*",
                                "/api/v1/public/projects/*/cover",
                                "/api/v1/public/projects/*/star-history",
                                "/api/v1/public/projects/*/scenarios",
                                "/api/v1/public/projects/*/scenarios/*",
                                "/api/v1/public/projects/*/scenarios/*/graph")
                        .permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/public/users/*", "/api/v1/public/users/*/avatar",
                                "/api/v1/public/users/*/activity", "/api/v1/public/users/*/pinned-projects",
                                "/api/v1/public/users/*/followers", "/api/v1/public/users/*/following")
                        .permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/users").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/login", "/api/v1/auth/refresh",
                                "/api/v1/auth/logout", "/api/v1/auth/password-recovery/code",
                                "/api/v1/auth/password-recovery/reset")
                        .permitAll()
                        .requestMatchers("/api/v1/admin/**").hasRole("ADMIN")
                        .requestMatchers(SecurityConfig::isFrontendRead).permitAll()
                        .anyRequest().authenticated())

                .formLogin(form -> form.disable())

                .httpBasic(basic -> basic.disable())
                // disable the /logout endpoint since we are using REST endpoints
                .logout(logout -> logout.disable())

                // Stateless JWT authenticates every request in JwtRequestFilter; without a no-op strategy,
                // Spring's default CsrfAuthenticationStrategy rotates XSRF-TOKEN on every authenticated read/write.
                .csrf(csrf -> csrf
                        .spa()
                        .sessionAuthenticationStrategy(new NullAuthenticatedSessionStrategy()))

                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))

                .addFilterBefore(new JwtRequestFilter(userDetailsService, jwtTokenProvider),
                        UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    private static boolean isFrontendRead(HttpServletRequest request) {
        String method = request.getMethod();
        if (!HttpMethod.GET.matches(method) && !HttpMethod.HEAD.matches(method)) {
            return false;
        }
        return !SpaWebConfig.isReservedBackendPath(SpaWebConfig.applicationPath(request));
    }
}
