package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.shared.TestDatabase;
import java.sql.Timestamp;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class EmailVerificationMigrationIntegrationTests {

    static final TestDatabase testDatabase = TestDatabase.create();

    @Test
    void marksExistingZeroOneAccountsVerifiedAndEnforcesSingleActiveCodePerPurpose() {
        var dataSource = new DriverManagerDataSource(
                testDatabase.url(), testDatabase.username(), testDatabase.password());
        var jdbc = new JdbcTemplate(dataSource);

        Flyway.configure().dataSource(dataSource).target("37").load().migrate();
        jdbc.update("""
                INSERT INTO users (id, username, encoded_password, email, display_name, role, created_at, updated_at)
                VALUES (10, 'legacy_user', 'hash', 'legacy@example.com', 'Legacy User', 'USER',
                        TIMESTAMPTZ '2026-12-23 10:00:00+00', TIMESTAMPTZ '2026-12-23 10:00:00+00')
                """);

        Flyway.configure().dataSource(dataSource).load().migrate();

        Timestamp createdAt = jdbc.queryForObject(
                "SELECT created_at FROM users WHERE id = 10", Timestamp.class);
        Timestamp verifiedAt = jdbc.queryForObject(
                "SELECT email_verified_at FROM users WHERE id = 10", Timestamp.class);
        assertThat(verifiedAt).isNotNull().isEqualTo(createdAt);

        // Partial unique index forbids two active codes for the same (user_id, purpose).
        jdbc.update("""
                INSERT INTO account_verification_codes
                    (user_id, purpose, target_email, code_hash, attempts, created_at, expires_at)
                VALUES (10, 'EMAIL_VERIFICATION', 'legacy@example.com', 'h1', 0, now(), now() + interval '10 minutes')
                """);
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO account_verification_codes
                    (user_id, purpose, target_email, code_hash, attempts, created_at, expires_at)
                VALUES (10, 'EMAIL_VERIFICATION', 'legacy@example.com', 'h2', 0, now(), now() + interval '10 minutes')
                """)).isInstanceOf(DataIntegrityViolationException.class);
    }
}
