package es.codeurjc.infracture.shared.api;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.PathResourceResolver;
import org.springframework.web.util.UrlPathHelper;

@Configuration
public class SpaWebConfig implements WebMvcConfigurer {

    private static final List<String> RESERVED_PREFIXES = List.of("api", "actuator", "v3", "swagger-ui", "error");
    private static final UrlPathHelper URL_PATH_HELPER = new UrlPathHelper();

    private final String[] staticLocations;

    public SpaWebConfig(
            @Value("${spring.web.resources.static-locations:classpath:/static/}") String[] staticLocations) {
        this.staticLocations = Arrays.stream(staticLocations)
                .map(String::trim)
                .filter(location -> !location.isEmpty())
                .map(location -> location.endsWith("/") ? location : location + "/")
                .toArray(String[]::new);
    }

    public static String applicationPath(HttpServletRequest request) {
        return URL_PATH_HELPER.getPathWithinApplication(request);
    }

    public static boolean isReservedBackendPath(String rawPath) {
        if (rawPath == null || rawPath.isEmpty()) {
            return false;
        }
        String path = rawPath.startsWith("/") ? rawPath.substring(1) : rawPath;
        return "swagger-ui.html".equals(path)
                || RESERVED_PREFIXES.stream().anyMatch(prefix -> path.equals(prefix) || path.startsWith(prefix + "/"));
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        String[] assetLocations = Arrays.stream(staticLocations)
                .map(location -> location + "assets/")
                .toArray(String[]::new);
        registry.addResourceHandler("/assets/**")
                .addResourceLocations(assetLocations)
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable());

        registry.addResourceHandler("/**")
                .addResourceLocations(staticLocations)
                .setCacheControl(CacheControl.noCache())
                .resourceChain(true)
                .addResolver(new PathResourceResolver() {
                    @Override
                    protected Resource getResource(String resourcePath, Resource location) throws IOException {
                        if (isReservedBackendPath(resourcePath)) {
                            return null;
                        }
                        if (!resourcePath.isEmpty() && !"/".equals(resourcePath)) {
                            Resource requested = location.createRelative(resourcePath);
                            if (requested.exists() && requested.isReadable()) {
                                return requested;
                            }
                            if (resourcePath.contains(".")) {
                                return null;
                            }
                        }
                        Resource index = location.createRelative("index.html");
                        return index.exists() && index.isReadable() ? index : null;
                    }
                });
    }
}
