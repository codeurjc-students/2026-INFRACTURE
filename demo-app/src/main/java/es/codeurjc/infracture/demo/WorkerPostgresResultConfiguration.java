package es.codeurjc.infracture.demo;

import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PostConstruct;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

// Configures the Worker's optional PostgreSQL result store when RESULT_URL uses postgresql://.
// Short connect/socket/pool timeouts keep /health under the 2 s container probe and shutdown under 4 s.
// Exposing the DataSource activates Actuator's db health indicator without activating HTTP ItemStore beans.
@Configuration
@ConditionalOnExpression("'${APP_ROLE:}' == 'worker' && '${RESULT_URL:}'.startsWith('postgresql://')")
public class WorkerPostgresResultConfiguration {

    private static final long BASE_CONNECTION_TIMEOUT_MS = 1000;
    private static final long VALIDATION_TIMEOUT_MS = 750;
    private static final int MIN_IDLE_CONNECTIONS = 1;
    private static final long INITIALIZATION_LOCK = 1001L;

    @Bean
    public DataSource workerResultDataSource(
            @Value("${RESULT_URL}") String url,
            @Value("${RESULT_USER}") String user,
            @Value("${RESULT_PASSWORD:}") String password,
            @Value("${CONCURRENCY:1}") int concurrency,
            @Value("${RESULT_QUERY_DELAY_MS:0}") int queryDelayMs) {
        if (!url.startsWith("postgresql://")) {
            throw new IllegalStateException("RESULT_URL must start with postgresql://");
        }
        if (concurrency < TaskTopology.MIN_CONCURRENCY || concurrency > TaskTopology.MAX_CONCURRENCY) {
            throw new IllegalStateException("CONCURRENCY must be between %d and %d"
                    .formatted(TaskTopology.MIN_CONCURRENCY, TaskTopology.MAX_CONCURRENCY));
        }
        if (queryDelayMs < TaskTopology.MIN_QUERY_DELAY_MS || queryDelayMs > TaskTopology.MAX_QUERY_DELAY_MS) {
            throw new IllegalStateException("RESULT_QUERY_DELAY_MS must be between %d and %d"
                    .formatted(TaskTopology.MIN_QUERY_DELAY_MS, TaskTopology.MAX_QUERY_DELAY_MS));
        }
        // Leaves time for pg_sleep within the 4 s shutdown timeout.
        int socketTimeoutSeconds = (queryDelayMs + 999) / 1000 + 1;
        HikariDataSource dataSource = new HikariDataSource();
        dataSource.setJdbcUrl("jdbc:" + url);
        dataSource.setUsername(user);
        dataSource.setPassword(password);
        dataSource.setConnectionTimeout(BASE_CONNECTION_TIMEOUT_MS);
        dataSource.setValidationTimeout(VALIDATION_TIMEOUT_MS);
        // One extra for /health.
        dataSource.setMaximumPoolSize(concurrency + 1);
        dataSource.setMinimumIdle(MIN_IDLE_CONNECTIONS);
        dataSource.addDataSourceProperty("connectTimeout", "1");
        dataSource.addDataSourceProperty("socketTimeout", String.valueOf(socketTimeoutSeconds));
        return dataSource;
    }

    @Bean
    public PostgresWorkerResultStore workerResultStore(
            JdbcClient jdbc,
            TransactionTemplate transactions,
            @Value("${RESULT_QUERY_DELAY_MS:0}") int queryDelayMs) {
        return new PostgresWorkerResultStore(jdbc, transactions, queryDelayMs);
    }

    public static class PostgresWorkerResultStore implements WorkerResultStore {

        private final JdbcClient jdbc;
        private final TransactionTemplate transactions;
        private final int queryDelayMs;

        public PostgresWorkerResultStore(JdbcClient jdbc, TransactionTemplate transactions) {
            this(jdbc, transactions, 0);
        }

        public PostgresWorkerResultStore(JdbcClient jdbc, TransactionTemplate transactions, int queryDelayMs) {
            if (queryDelayMs < TaskTopology.MIN_QUERY_DELAY_MS || queryDelayMs > TaskTopology.MAX_QUERY_DELAY_MS) {
                throw new IllegalStateException("RESULT_QUERY_DELAY_MS must be between %d and %d"
                        .formatted(TaskTopology.MIN_QUERY_DELAY_MS, TaskTopology.MAX_QUERY_DELAY_MS));
            }
            this.jdbc = jdbc;
            this.transactions = transactions;
            this.queryDelayMs = queryDelayMs;
        }

        // Runs before SimpleMessageListenerContainer starts consuming so the table exists for the first message,
        // and fails fast on startup if PostgreSQL cannot be prepared.
        @PostConstruct
        void initialize() {
            transactions.executeWithoutResult(_ -> {
                jdbc.sql("SELECT pg_advisory_xact_lock(?)").param(INITIALIZATION_LOCK).query().singleRow();
                jdbc.sql("""
                        CREATE TABLE IF NOT EXISTS task_results (
                            task_id VARCHAR(255) PRIMARY KEY,
                            sequence BIGINT,
                            worker VARCHAR(100) NOT NULL,
                            attempts INTEGER NOT NULL CHECK (attempts >= 1),
                            processed_at TIMESTAMP WITH TIME ZONE NOT NULL)
                        """).update();
            });
        }

        // Commits before the manual ACK, so no acknowledged result is lost.
        @Override
        public boolean save(TaskResult result) {
            if (queryDelayMs <= 0) {
                return insertResult(result) > 0;
            }
            Integer inserted = transactions.execute(_ -> {
                jdbc.sql("SELECT pg_sleep(?)").param(queryDelayMs / 1000.0).query().singleRow();
                return insertResult(result);
            });
            return inserted != null && inserted > 0;
        }

        private int insertResult(TaskResult result) {
            return jdbc.sql("""
                    INSERT INTO task_results (task_id, sequence, worker, attempts, processed_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (task_id) DO NOTHING
                    """)
                    .param(1, result.taskId())
                    .param(2, result.sequence(), Types.BIGINT)
                    .param(3, result.worker())
                    .param(4, result.attempts())
                    .param(5, OffsetDateTime.ofInstant(result.processedAt(), ZoneOffset.UTC))
                    .update();
        }
    }
}
