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

    private static final long CONNECTION_TIMEOUT_MS = 1000;
    private static final long VALIDATION_TIMEOUT_MS = 750;
    private static final int MAX_CONNECTIONS = 3;
    // Distinct from ItemStore's advisory lock so concurrent HTTP and Worker startups on a shared DB never contend.
    private static final long INITIALIZATION_LOCK = 1001L;

    @Bean
    public DataSource workerResultDataSource(
            @Value("${RESULT_URL}") String url,
            @Value("${RESULT_USER}") String user,
            @Value("${RESULT_PASSWORD:}") String password) {
        if (!url.startsWith("postgresql://")) {
            throw new IllegalStateException("RESULT_URL must start with postgresql://");
        }
        HikariDataSource dataSource = new HikariDataSource();
        dataSource.setJdbcUrl("jdbc:" + url);
        dataSource.setUsername(user);
        dataSource.setPassword(password);
        dataSource.setConnectionTimeout(CONNECTION_TIMEOUT_MS);
        dataSource.setValidationTimeout(VALIDATION_TIMEOUT_MS);
        dataSource.setMaximumPoolSize(MAX_CONNECTIONS);
        dataSource.addDataSourceProperty("connectTimeout", "1");
        dataSource.addDataSourceProperty("socketTimeout", "1");
        return dataSource;
    }

    @Bean
    public PostgresWorkerResultStore workerResultStore(JdbcClient jdbc, TransactionTemplate transactions) {
        return new PostgresWorkerResultStore(jdbc, transactions);
    }

    public static class PostgresWorkerResultStore implements WorkerResultStore {

        private final JdbcClient jdbc;
        private final TransactionTemplate transactions;

        public PostgresWorkerResultStore(JdbcClient jdbc, TransactionTemplate transactions) {
            this.jdbc = jdbc;
            this.transactions = transactions;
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

        // Single autocommit statement commits on PostgreSQL before returning, ensuring durability prior to manual ACK.
        @Override
        public boolean save(TaskResult result) {
            int inserted = jdbc.sql("""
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
            return inserted > 0;
        }
    }
}
