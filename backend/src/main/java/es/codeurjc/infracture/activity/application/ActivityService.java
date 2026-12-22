package es.codeurjc.infracture.activity.application;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

// Counts what an account created and ran each day. It reads the rows themselves, so deleting a project also
// deletes its activity.
@Service
public class ActivityService {

    private static final int WEEKS_BEFORE_THIS_ONE = 52;

    private static final String FIND = """
            WITH shown AS (
                SELECT id, created_at FROM projects
                WHERE owner_id = :ownerId
                  AND deletion_requested_at IS NULL
                  AND (NOT :publicOnly OR visibility = 'PUBLIC')
            ), shown_scenarios AS (
                SELECT s.id, s.created_at FROM scenarios s
                JOIN shown p ON p.id = s.project_id
                WHERE s.deletion_requested_at IS NULL
            )
            SELECT kind, created_at FROM (
                SELECT 'PROJECT' AS kind, created_at FROM shown
                UNION ALL
                SELECT 'SCENARIO', created_at FROM shown_scenarios
                UNION ALL
                SELECT 'RUN', e.created_at FROM executions e JOIN shown_scenarios s ON s.id = e.scenario_id
            ) activity
            WHERE created_at >= :from AND created_at < :until
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final Clock clock;

    public ActivityService(NamedParameterJdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    public Activity getOwnActivity(Long ownerId, ZoneId zone) {
        return read(ownerId, zone, false);
    }

    // Only what happened in the projects that are public now.
    public Activity getPublicActivity(Long ownerId) {
        return read(ownerId, ZoneOffset.UTC, true);
    }

    // The days are told apart here: PostgreSQL reads a zone such as UTC+1 with the opposite sign.
    private Activity read(Long ownerId, ZoneId zone, boolean publicOnly) {
        LocalDate today = LocalDate.now(clock.withZone(zone));
        LocalDate from = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
                .minusWeeks(WEEKS_BEFORE_THIS_ONE);
        Map<LocalDate, int[]> days = new TreeMap<>();
        jdbc.query(FIND, Map.of(
                "ownerId", ownerId,
                "publicOnly", publicOnly,
                "from", Timestamp.from(from.atStartOfDay(zone).toInstant()),
                "until", Timestamp.from(today.plusDays(1).atStartOfDay(zone).toInstant())), row -> {
                    LocalDate day = row.getTimestamp("created_at").toInstant().atZone(zone).toLocalDate();
                    int[] counts = days.computeIfAbsent(day, key -> new int[3]);
                    switch (row.getString("kind")) {
                        case "PROJECT" -> counts[0]++;
                        case "SCENARIO" -> counts[1]++;
                        default -> counts[2]++;
                    }
                });
        List<Activity.Day> done = days.entrySet().stream()
                .map(day -> new Activity.Day(day.getKey(), day.getValue()[0], day.getValue()[1],
                        day.getValue()[2]))
                .toList();
        return new Activity(from, today, done);
    }
}
