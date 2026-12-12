package es.codeurjc.infracture.shared;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.testcontainers.postgresql.PostgreSQLContainer;

// A new, empty database on the one PostgreSQL that all the tests of this JVM share. The server outlives every
// test class on purpose: Spring keeps finished contexts cached, and with their server gone each of them held
// the next class for 30 seconds while its scheduled tasks waited for a connection.
public record TestDatabase(String url, String username, String password) {

    private static final AtomicInteger CREATED = new AtomicInteger();

    public static TestDatabase create() {
        String name = "test_" + CREATED.incrementAndGet();
        PostgreSQLContainer server = Server.INSTANCE;
        try (Connection connection = DriverManager.getConnection(server.getJdbcUrl(), server.getUsername(),
                server.getPassword()); Statement statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + name);
        } catch (SQLException exception) {
            throw new IllegalStateException("The test database could not be created", exception);
        }
        return new TestDatabase("jdbc:postgresql://%s:%d/%s".formatted(server.getHost(),
                server.getMappedPort(PostgreSQLContainer.POSTGRESQL_PORT), name), server.getUsername(),
                server.getPassword());
    }

    public void register(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", this::url);
        registry.add("spring.datasource.username", this::username);
        registry.add("spring.datasource.password", this::password);
    }

    // Started with the first database. Testcontainers removes it when the JVM ends.
    private static final class Server {

        private static final PostgreSQLContainer INSTANCE = new PostgreSQLContainer("postgres:18.7-alpine")
                // Every cached context keeps its own connection pool.
                .withCommand("postgres", "-c", "fsync=off", "-c", "max_connections=500");

        static {
            INSTANCE.start();
        }
    }
}
