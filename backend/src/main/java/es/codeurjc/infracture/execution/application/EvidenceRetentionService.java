package es.codeurjc.infracture.execution.application;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

// Purges expired evidence (logs after 7d, events and metrics after 30d by default) while keeping
// execution summaries, frozen snapshots, executed identities and unexpired or other-account data.
// Deadlines are counted from released_at so active runs are never touched during capture.
@Service
public class EvidenceRetentionService {

    static final int BATCH_SIZE = 200;

    // Queries start from executions past the deadline and probe with EXISTS so PostgreSQL uses the
    // execution_id indexes instead of scanning every event or sample row on each scheduled tick.
    private static final String FIND_EXPIRED_LOGS = """
            SELECT x.id
            FROM executions x
            WHERE x.released_at IS NOT NULL
              AND x.released_at <= :cutoff
              AND EXISTS (
                  SELECT 1 FROM execution_events ee
                  WHERE ee.execution_id = x.id AND ee.kind = 'LOG'
              )
            ORDER BY x.id
            LIMIT :batchSize
            """;

    private static final String DELETE_LOGS = """
            DELETE FROM execution_events
            WHERE execution_id IN (:ids)
              AND kind = 'LOG'
            """;

    private static final String MARK_LOGS_PURGED = """
            UPDATE executions
            SET logs_purged_at = COALESCE(logs_purged_at, :now)
            WHERE id IN (:ids)
            """;

    private static final String FIND_EXPIRED_EVENTS = """
            SELECT x.id
            FROM executions x
            WHERE x.released_at IS NOT NULL
              AND x.released_at <= :cutoff
              AND EXISTS (
                  SELECT 1 FROM execution_events ee
                  WHERE ee.execution_id = x.id AND ee.kind IN ('STATE', 'EVENT')
              )
            ORDER BY x.id
            LIMIT :batchSize
            """;

    private static final String DELETE_EVENTS = """
            DELETE FROM execution_events
            WHERE execution_id IN (:ids)
              AND kind IN ('STATE', 'EVENT')
            """;

    private static final String MARK_EVENTS_PURGED = """
            UPDATE executions
            SET events_purged_at = COALESCE(events_purged_at, :now)
            WHERE id IN (:ids)
            """;

    private static final String FIND_EXPIRED_METRICS = """
            SELECT x.id
            FROM executions x
            WHERE x.released_at IS NOT NULL
              AND x.released_at <= :cutoff
              AND EXISTS (
                  SELECT 1
                  FROM executed_components ec
                  JOIN execution_metric_samples s ON s.executed_component_id = ec.id
                  WHERE ec.execution_id = x.id
              )
            ORDER BY x.id
            LIMIT :batchSize
            """;

    private static final String DELETE_METRICS = """
            DELETE FROM execution_metric_samples
            WHERE executed_component_id IN (
                SELECT id FROM executed_components WHERE execution_id IN (:ids)
            )
            """;

    private static final String MARK_METRICS_PURGED = """
            UPDATE executions
            SET metrics_purged_at = COALESCE(metrics_purged_at, :now)
            WHERE id IN (:ids)
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final Clock clock;
    private final TransactionTemplate transactions;
    private final EvidenceRetentionPolicy policy;

    public EvidenceRetentionService(
            NamedParameterJdbcTemplate jdbc,
            Clock clock,
            PlatformTransactionManager transactionManager,
            EvidenceRetentionPolicy policy) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
        this.policy = policy;
    }

    public record PurgeReport(int purgedLogs, int purgedEvents, int purgedMetrics) {
    }

    public EvidenceRetentionPolicy policy() {
        return policy;
    }

    @Scheduled(fixedDelayString = "${infracture.execution.retention.purge-interval:1h}")
    public void purgeScheduled() {
        purge(clock.instant());
    }

    // Purges each category independently in bounded transactions. Running it twice at the same instant
    // deletes nothing on the second call and preserves executions that never collected evidence.
    public PurgeReport purge(Instant now) {
        int logs = purgeCategory(FIND_EXPIRED_LOGS, DELETE_LOGS, MARK_LOGS_PURGED, now.minus(policy.logs()), now);
        int events = purgeCategory(FIND_EXPIRED_EVENTS, DELETE_EVENTS, MARK_EVENTS_PURGED, now.minus(policy.events()),
                now);
        int metrics = purgeCategory(FIND_EXPIRED_METRICS, DELETE_METRICS, MARK_METRICS_PURGED,
                now.minus(policy.metrics()), now);
        return new PurgeReport(logs, events, metrics);
    }

    private int purgeCategory(String findSql, String deleteSql, String markSql, Instant cutoff, Instant now) {
        int totalDeleted = 0;
        Timestamp cutoffTs = Timestamp.from(cutoff.truncatedTo(ChronoUnit.MICROS));
        Timestamp nowTs = Timestamp.from(now.truncatedTo(ChronoUnit.MICROS));
        while (true) {
            Integer deleted = transactions.execute(status -> {
                List<Long> ids = jdbc.queryForList(findSql,
                        Map.of("cutoff", cutoffTs, "batchSize", BATCH_SIZE), Long.class);
                if (ids.isEmpty()) {
                    return 0;
                }
                int rows = jdbc.update(deleteSql, Map.of("ids", ids));
                jdbc.update(markSql, Map.of("ids", ids, "now", nowTs));
                return rows;
            });
            if (deleted == null || deleted == 0) {
                return totalDeleted;
            }
            totalDeleted += deleted;
        }
    }
}
