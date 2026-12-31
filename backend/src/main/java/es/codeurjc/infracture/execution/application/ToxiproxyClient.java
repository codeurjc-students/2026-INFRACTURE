package es.codeurjc.infracture.execution.application;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Route;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

// Populates and verifies Toxiproxy routes over its authenticated HTTP API. Wraps every transport,
// HTTP or JSON failure into RuntimeEngineException so an execution never stays stuck in STARTING.
@Component
class ToxiproxyClient {

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(2);
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(5);
    private static final TypeReference<Map<String, ProxyState>> PROXY_MAP = new TypeReference<>() {
    };

    private final JsonMapper jsonMapper;
    private final Duration connectTimeout;
    private final Duration requestTimeout;

    @Autowired
    ToxiproxyClient(JsonMapper jsonMapper) {
        this(jsonMapper, CONNECT_TIMEOUT, REQUEST_TIMEOUT);
    }

    ToxiproxyClient(JsonMapper jsonMapper, Duration connectTimeout, Duration requestTimeout) {
        this.jsonMapper = jsonMapper;
        this.connectTimeout = connectTimeout;
        this.requestTimeout = requestTimeout;
    }

    void populate(URI baseUri, String authToken, List<Route> routes) {
        List<Map<String, Object>> payload = new ArrayList<>(routes.size());
        for (Route route : routes) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("name", route.key());
            entry.put("listen", "0.0.0.0:" + route.listenPort());
            entry.put("upstream", route.upstream());
            entry.put("enabled", true);
            payload.add(entry);
        }
        String body;
        try {
            body = jsonMapper.writeValueAsString(payload);
        } catch (JacksonException exception) {
            throw new RuntimeEngineException("Could not encode proxy routes: " + exception.getMessage(), exception);
        }
        HttpRequest request = requestBuilder(baseUri, "/populate", authToken)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> response = send("populate proxy routes", request);
        if (response.statusCode() / 100 != 2) {
            throw new RuntimeEngineException(
                    "Connection proxy rejected route setup with status %d".formatted(response.statusCode()));
        }
        verifyRoutes(baseUri, authToken, routes);
    }

    void verifyRoutes(URI baseUri, String authToken, List<Route> routes) {
        HttpRequest request = requestBuilder(baseUri, "/proxies", authToken).GET().build();
        HttpResponse<String> response = send("verify proxy routes", request);
        if (response.statusCode() / 100 != 2) {
            throw new RuntimeEngineException(
                    "Connection proxy verification failed with status %d".formatted(response.statusCode()));
        }
        Map<String, ProxyState> active;
        try {
            active = jsonMapper.readValue(response.body(), PROXY_MAP);
        } catch (JacksonException exception) {
            throw new RuntimeEngineException("Connection proxy returned invalid route data: " + exception.getMessage(),
                    exception);
        }
        for (Route expected : routes) {
            ProxyState actual = active == null ? null : active.get(expected.key());
            if (actual == null || !actual.enabled() || !expected.upstream().equals(actual.upstream())) {
                throw new RuntimeEngineException("Connection proxy is missing active route " + expected.key());
            }
        }
    }

    private HttpRequest.Builder requestBuilder(URI baseUri, String path, String authToken) {
        if (authToken == null || authToken.isBlank()) {
            throw new RuntimeEngineException("Connection proxy authentication token is missing");
        }
        URI target;
        try {
            target = baseUri.resolve(path);
        } catch (IllegalArgumentException exception) {
            throw new RuntimeEngineException("Invalid connection proxy URI: " + exception.getMessage(), exception);
        }
        return HttpRequest.newBuilder(target)
                .timeout(requestTimeout)
                .header("Authorization", "Bearer " + authToken);
    }

    private HttpResponse<String> send(String action, HttpRequest request) {
        try (HttpClient client = HttpClient.newBuilder().connectTimeout(connectTimeout).build()) {
            return client.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (IOException exception) {
            String detail = exception.getMessage();
            String reason = detail == null || detail.isBlank() ? "the connection proxy did not answer" : detail;
            throw new RuntimeEngineException("Could not " + action + ": " + reason, exception);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new RuntimeEngineException("Interrupted while trying to " + action, exception);
        } catch (IllegalArgumentException exception) {
            throw new RuntimeEngineException("Invalid request to " + action + ": " + exception.getMessage(), exception);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record ProxyState(String name, String listen, String upstream, boolean enabled) {
    }
}
