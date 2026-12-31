package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Route;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ToxiproxyClientTests {

    private static final String TOKEN = "test-ephemeral-token";
    private static final List<Route> ROUTES = List.of(
            new Route("a:database:b", "p-b", 20000, "c-b:5432"),
            new Route("workload:a", "p-a", 20001, "c-a:8080"));

    private HttpServer server;
    private URI baseUri;
    private ToxiproxyClient client;

    @BeforeEach
    void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        baseUri = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        client = new ToxiproxyClient(JsonMapper.builder().build(), Duration.ofSeconds(1), Duration.ofSeconds(2));
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    @Test
    void populatesAndVerifiesRoutesWithBearerAuthentication() {
        AtomicReference<String> authHeader = new AtomicReference<>();
        AtomicReference<String> populateBody = new AtomicReference<>();
        server.createContext("/populate", exchange -> {
            authHeader.set(exchange.getRequestHeaders().getFirst("Authorization"));
            populateBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = "{\"proxies\":[]}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(201, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.createContext("/proxies", exchange -> {
            if (!("Bearer " + TOKEN).equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
                exchange.sendResponseHeaders(401, -1);
                exchange.close();
                return;
            }
            byte[] response = """
                    {
                      "a:database:b": {"name": "a:database:b", "listen": "0.0.0.0:20000", "upstream": "c-b:5432", "enabled": true},
                      "workload:a": {"name": "workload:a", "listen": "0.0.0.0:20001", "upstream": "c-a:8080", "enabled": true}
                    }
                    """.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });

        client.populate(baseUri, TOKEN, ROUTES);

        assertThat(authHeader.get()).isEqualTo("Bearer " + TOKEN);
        assertThat(populateBody.get())
                .contains("\"name\":\"a:database:b\"", "\"listen\":\"0.0.0.0:20000\"", "\"upstream\":\"c-b:5432\"")
                .contains("\"name\":\"workload:a\"", "\"listen\":\"0.0.0.0:20001\"", "\"upstream\":\"c-a:8080\"");
    }

    @Test
    void opensANewConnectionForEachRequest() {
        List<InetSocketAddress> callers = new CopyOnWriteArrayList<>();
        server.createContext("/proxies", exchange -> {
            callers.add(exchange.getRemoteAddress());
            byte[] response = "{}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });

        client.verifyRoutes(baseUri, TOKEN, List.of());
        client.verifyRoutes(baseUri, TOKEN, List.of());

        assertThat(callers).hasSize(2).doesNotHaveDuplicates();
    }

    @Test
    void wrapsHttpRejectionMissingRoutesMalformedJsonAndTransportErrorsInRuntimeEngineException() {
        AtomicInteger status = new AtomicInteger(401);
        AtomicReference<String> proxiesJson = new AtomicReference<>("{}");
        server.createContext("/populate", exchange -> {
            exchange.sendResponseHeaders(status.get(), -1);
            exchange.close();
        });
        server.createContext("/proxies", exchange -> {
            byte[] body = proxiesJson.get().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });

        assertThatThrownBy(() -> client.populate(baseUri, TOKEN, ROUTES))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessageContaining("status 401");

        status.set(201);
        assertThatThrownBy(() -> client.populate(baseUri, TOKEN, ROUTES))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessageContaining("missing active route a:database:b");

        proxiesJson.set("""
                {
                  "a:database:b": {"name": "a:database:b", "listen": "0.0.0.0:20000", "upstream": "c-b:5432", "enabled": false},
                  "workload:a": {"name": "workload:a", "listen": "0.0.0.0:20001", "upstream": "c-a:8080", "enabled": true}
                }
                """);
        assertThatThrownBy(() -> client.verifyRoutes(baseUri, TOKEN, ROUTES))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessageContaining("missing active route a:database:b");

        proxiesJson.set("{not-json");
        assertThatThrownBy(() -> client.verifyRoutes(baseUri, TOKEN, ROUTES))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessageContaining("invalid route data");

        assertThatThrownBy(() -> client.verifyRoutes(baseUri, "", ROUTES))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessage("Connection proxy authentication token is missing");

        server.stop(0);
        assertThatThrownBy(() -> client.verifyRoutes(baseUri, TOKEN, ROUTES))
                .isInstanceOf(RuntimeEngineException.class)
                .hasMessage("Could not verify proxy routes: the connection proxy did not answer");
    }
}
