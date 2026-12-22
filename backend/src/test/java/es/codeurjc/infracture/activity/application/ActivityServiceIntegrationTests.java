package es.codeurjc.infracture.activity.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.activity.application.Activity.Day;
import es.codeurjc.infracture.shared.TestDatabase;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@DataJpaTest(properties = "spring.jpa.hibernate.ddl-auto=validate")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class ActivityServiceIntegrationTests {

    // A Tuesday; in Tokyo it is already Wednesday.
    private static final Instant NOW = Instant.parse("2026-12-22T18:00:00Z");
    private static final LocalDate MONDAY_A_YEAR_AGO = LocalDate.parse("2025-12-22");
    private static final ZoneId TOKYO = ZoneId.of("Asia/Tokyo");

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private JdbcTemplate jdbc;

    private ActivityService service;
    private long alice;
    private long bob;

    @BeforeEach
    void createAccounts() {
        service = new ActivityService(new NamedParameterJdbcTemplate(jdbc), Clock.fixed(NOW, ZoneOffset.UTC));
        alice = user("alice");
        bob = user("bob");
    }

    @Test
    void countsWhatTheOwnerCreatedAndRanEachDayAndShowsOthersOnlyThePublicProjects() {
        long open = project(alice, "PUBLIC", "2026-12-01T10:00:00Z");
        long secret = project(alice, "PRIVATE", "2026-12-01T11:00:00Z");
        long openScenario = scenario(open, "2026-12-01T12:00:00Z");
        long secretScenario = scenario(secret, "2026-12-01T13:00:00Z");
        run(openScenario, "2026-12-01T14:00:00Z");
        run(secretScenario, "2026-12-01T15:00:00Z");
        run(secretScenario, "2026-12-05T15:00:00Z");
        run(scenario(project(bob, "PUBLIC", "2026-12-01T10:00:00Z"), "2026-12-01T10:00:00Z"), "2026-12-01T10:00:00Z");

        Activity own = service.getOwnActivity(alice, ZoneOffset.UTC);
        assertThat(own.from()).isEqualTo(MONDAY_A_YEAR_AGO);
        assertThat(own.to()).isEqualTo("2026-12-22");
        assertThat(own.days()).containsExactly(
                new Day(LocalDate.parse("2026-12-01"), 2, 2, 2),
                new Day(LocalDate.parse("2026-12-05"), 0, 0, 1));
        assertThat(service.getPublicActivity(alice).days())
                .containsExactly(new Day(LocalDate.parse("2026-12-01"), 1, 1, 1));
    }

    @Test
    void leavesOutWhatIsBeingDeleted() {
        long kept = project(alice, "PUBLIC", "2026-12-01T10:00:00Z");
        long doomedScenario = scenario(kept, "2026-12-02T10:00:00Z");
        run(doomedScenario, "2026-12-03T10:00:00Z");
        long doomed = project(alice, "PUBLIC", "2026-12-04T10:00:00Z");
        run(scenario(doomed, "2026-12-05T10:00:00Z"), "2026-12-06T10:00:00Z");
        jdbc.update("UPDATE scenarios SET deletion_requested_at = now() WHERE id = ?", doomedScenario);
        jdbc.update("UPDATE projects SET deletion_requested_at = now() WHERE id = ?", doomed);

        Day onlyDay = new Day(LocalDate.parse("2026-12-01"), 1, 0, 0);
        assertThat(service.getOwnActivity(alice, ZoneOffset.UTC).days()).containsExactly(onlyDay);
        assertThat(service.getPublicActivity(alice).days()).containsExactly(onlyDay);
    }

    @Test
    void cutsTheDaysAndTheYearWhereTheZoneOfTheOwnerDoes() {
        // The year of Tokyo starts at 15:00 UTC of the day before.
        project(alice, "PUBLIC", "2025-12-21T14:59:59Z");
        project(alice, "PUBLIC", "2025-12-21T15:00:00Z");
        project(alice, "PUBLIC", "2026-12-22T17:00:00Z");

        Activity tokyo = service.getOwnActivity(alice, TOKYO);
        assertThat(tokyo.from()).isEqualTo(MONDAY_A_YEAR_AGO);
        assertThat(tokyo.to()).isEqualTo("2026-12-23");
        assertThat(tokyo.days()).containsExactly(
                new Day(MONDAY_A_YEAR_AGO, 1, 0, 0),
                new Day(LocalDate.parse("2026-12-23"), 1, 0, 0));
        assertThat(service.getPublicActivity(alice).days())
                .containsExactly(new Day(LocalDate.parse("2026-12-22"), 1, 0, 0));
        // West of Greenwich, whatever PostgreSQL understands by UTC-5.
        assertThat(service.getOwnActivity(alice, ZoneId.of("UTC-5")).days())
                .containsExactly(new Day(LocalDate.parse("2026-12-22"), 1, 0, 0));
    }

    private long user(String name) {
        return insert("""
                INSERT INTO users (username, encoded_password, email, display_name, role, active, created_at,
                        updated_at, token_version)
                VALUES (?, 'hash', ? || '@example.com', 'Name', 'USER', TRUE, now(), now(), 0) RETURNING id
                """, name, name);
    }

    private long project(long owner, String visibility, String createdAt) {
        return insert("""
                INSERT INTO projects (owner_id, name, visibility, published_at, created_at, updated_at)
                SELECT ?, 'Lab', v, CASE v WHEN 'PUBLIC' THEN at END, at, at
                FROM (SELECT ? AS v, ?::timestamptz AS at) AS given RETURNING id
                """, owner, visibility, createdAt);
    }

    private long scenario(long project, String createdAt) {
        return insert("""
                INSERT INTO scenarios (project_id, name, revision, created_at, updated_at)
                VALUES (?, 'Main', 1, ?::timestamptz, now()) RETURNING id
                """, project, createdAt);
    }

    private void run(long scenario, String createdAt) {
        insert("""
                INSERT INTO executions (scenario_id, scenario_revision, phase, outcome, created_at, updated_at,
                        released_at, deadline_at)
                VALUES (?, 1, 'RELEASED', 'COMPLETED', ?::timestamptz, now(), now(), now()) RETURNING id
                """, scenario, createdAt);
    }

    private long insert(String sql, Object... values) {
        return jdbc.queryForObject(sql, Long.class, values);
    }
}
