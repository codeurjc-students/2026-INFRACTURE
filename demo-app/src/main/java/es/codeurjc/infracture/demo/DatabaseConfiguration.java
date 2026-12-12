package es.codeurjc.infracture.demo;

import com.zaxxer.hikari.HikariDataSource;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

// The experiment's PostgreSQL, active whenever DATABASE_URL is provided (DATABASE_CRUD, CACHE_ASIDE, ...).
// The plan gives its address and user in DATABASE_URL and DATABASE_USER, and its temporary password in
// DATABASE_PASSWORD. Health includes the connection.
@Configuration
@ConditionalOnProperty(name = "DATABASE_URL")
public class DatabaseConfiguration {

    // Short, so /health answers DOWN before its check times out.
    private static final long BASE_CONNECTION_TIMEOUT_MS = 1500;
    // 20 concurrent k6 requests plus room for /health.
    private static final int MAX_CONNECTIONS = 22;
    // Low, because several services may share one PostgreSQL.
    private static final int MIN_IDLE_CONNECTIONS = 2;

    // DATABASE_URL reads postgresql://host:port/database, which JDBC writes with a "jdbc:" prefix.
    @Bean
    public DataSource dataSource(
            @Value("${DATABASE_URL}") String url,
            @Value("${DATABASE_USER}") String user,
            @Value("${DATABASE_PASSWORD}") String password,
            @Value("${DATABASE_QUERY_DELAY_MS:0}") int queryDelayMs) {
        if (!url.startsWith("postgresql://")) {
            throw new IllegalStateException("DATABASE_URL must start with postgresql://");
        }
        if (queryDelayMs < 0 || queryDelayMs > TaskTopology.MAX_QUERY_DELAY_MS) {
            throw new IllegalStateException(
                    "DATABASE_QUERY_DELAY_MS must be between 0 and " + TaskTopology.MAX_QUERY_DELAY_MS);
        }
        HikariDataSource dataSource = new HikariDataSource();
        dataSource.setJdbcUrl("jdbc:" + url);
        dataSource.setUsername(user);
        dataSource.setPassword(password);
        dataSource.setConnectionTimeout(BASE_CONNECTION_TIMEOUT_MS);
        dataSource.setMaximumPoolSize(MAX_CONNECTIONS);
        dataSource.setMinimumIdle(MIN_IDLE_CONNECTIONS);
        return dataSource;
    }
}
