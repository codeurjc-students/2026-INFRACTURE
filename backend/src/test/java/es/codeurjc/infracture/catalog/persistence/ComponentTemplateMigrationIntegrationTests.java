package es.codeurjc.infracture.catalog.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class ComponentTemplateMigrationIntegrationTests {

    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    @Test
    void upgradesExistingCataloguePreservingDataAndUniqueKeys() {
        var dataSource = new DriverManagerDataSource(
                postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var jdbc = new JdbcTemplate(dataSource);

        Flyway.configure().dataSource(dataSource).target("2").load().migrate();
        jdbc.update(
                "UPDATE component_template SET name = 'Existing worker', enabled = false WHERE template_key = 'worker'");
        String original = "SELECT id, template_key, name, type, enabled FROM component_template ORDER BY id";
        var existingTemplates = jdbc.queryForList(original);
        assertThat(existingTemplates).hasSize(6);

        Flyway.configure().dataSource(dataSource).load().migrate();

        var migratedTemplates = jdbc.queryForList(original);
        assertThat(migratedTemplates.stream()
                .filter(template -> !"load-balancer".equals(template.get("template_key"))).toList())
                .isEqualTo(existingTemplates.stream()
                        .filter(template -> !"LOAD_GENERATOR".equals(template.get("type"))).toList());
        assertThat(migratedTemplates.stream()
                .filter(template -> "load-balancer".equals(template.get("template_key"))).toList())
                .singleElement()
                .satisfies(template -> {
                    assertThat(template.get("name")).isEqualTo("Load Balancer");
                    assertThat(template.get("type")).isEqualTo("LOAD_BALANCER");
                    assertThat(template.get("enabled")).isEqualTo(true);
                });
        assertThat(jdbc.queryForObject(
                "SELECT initial_configuration ->> 'profile' FROM component_template WHERE template_key = 'load-balancer'",
                String.class)).isEqualTo("ROUND_ROBIN");
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'healthCheckIntervalMs')::int FROM component_template WHERE template_key = 'load-balancer'",
                Integer.class)).isEqualTo(2000);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'unhealthyThreshold')::int FROM component_template WHERE template_key = 'load-balancer'",
                Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'healthyThreshold')::int FROM component_template WHERE template_key = 'load-balancer'",
                Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "SELECT initial_configuration ->> 'profile' FROM component_template WHERE template_key = 'worker'",
                String.class)).isEqualTo("CONSUMER");
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'processingMs')::int FROM component_template WHERE template_key = 'worker'",
                Integer.class)).isEqualTo(100);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'failurePercent')::int FROM component_template WHERE template_key = 'worker'",
                Integer.class)).isEqualTo(0);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'maxAttempts')::int FROM component_template WHERE template_key = 'worker'",
                Integer.class)).isEqualTo(3);
        assertThat(jdbc.update("""
                INSERT INTO component_template (template_key, name, type, enabled, initial_configuration)
                VALUES ('worker-variant', 'Worker variant', 'WORKER', true,
                        '{"profile": "CONSUMER", "parameters": {"processingMs": 100, "failurePercent": 0, "maxAttempts": 3}}')
                """)).isEqualTo(1);
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO component_template (template_key, name, type, enabled, initial_configuration)
                VALUES ('worker-variant', 'Duplicate key', 'REDIS', true, '{"profile": "DEFAULT", "parameters": {}}')
                """))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("uk_component_template_key");
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO component_template (template_key, name, type, enabled)
                VALUES ('no-initial', 'No initial configuration', 'REDIS', true)
                """))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("initial_configuration");
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO component_template (template_key, name, type, enabled, initial_configuration)
                VALUES ('load-again', 'Load Generator', 'LOAD_GENERATOR', true, '{"profile": "DEFAULT", "parameters": {}}')
                """))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("ck_component_template_type");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM component_template", Long.class)).isEqualTo(7L);
    }

    @Test
    void backfillsWorkerConsumerParametersAcrossTemplatesAndSavedComponentsPreservingUserValues() {
        try (PostgreSQLContainer fresh = new PostgreSQLContainer("postgres:18.7-alpine")) {
            fresh.start();
            var dataSource = new DriverManagerDataSource(fresh.getJdbcUrl(), fresh.getUsername(), fresh.getPassword());
            var jdbc = new JdbcTemplate(dataSource);

            Flyway.configure().dataSource(dataSource).target("26").load().migrate();

            jdbc.update("""
                    INSERT INTO component_template (template_key, name, type, enabled, initial_configuration)
                    VALUES
                        ('worker-no-params-key', 'Worker without params key', 'WORKER', true, '{"profile": "CONSUMER"}'::jsonb),
                        ('worker-custom-delay', 'Worker custom delay', 'WORKER', true,
                         '{"profile": "CONSUMER", "parameters": {"processingMs": 500}}'::jsonb)
                    """);
            jdbc.update("""
                    INSERT INTO users (username, encoded_password, email, display_name, role, active, created_at, updated_at)
                    VALUES ('alice', 'hash', 'alice@example.test', 'Alice', 'USER', true, NOW(), NOW())
                    """);
            Long userId = jdbc.queryForObject("SELECT id FROM users WHERE username = 'alice'", Long.class);
            jdbc.update("INSERT INTO projects (owner_id, name, created_at, updated_at) VALUES (?, 'Lab', NOW(), NOW())",
                    userId);
            Long projectId = jdbc.queryForObject("SELECT id FROM projects WHERE name = 'Lab'", Long.class);
            jdbc.update(
                    "INSERT INTO scenarios (project_id, name, revision, created_at, updated_at) VALUES (?, 'Workers', 2, NOW(), NOW())",
                    projectId);
            Long scenarioId = jdbc.queryForObject("SELECT id FROM scenarios WHERE name = 'Workers'", Long.class);
            jdbc.update("""
                    INSERT INTO components (scenario_id, component_key, template_key, type, name, position_x, position_y, profile, parameters)
                    VALUES
                        (?, '11111111-1111-1111-1111-111111111111', 'worker', 'WORKER', 'w-existing', 0, 0, 'CONSUMER', '{"maxAttempts": 5}'::jsonb),
                        (?, '22222222-2222-2222-2222-222222222222', 'worker', 'WORKER', 'w-null-profile', 0, 0, NULL, '{}'::jsonb)
                    """, scenarioId, scenarioId);
            jdbc.update("""
                    INSERT INTO executions (scenario_id, scenario_revision, phase, plan, created_at, updated_at, deadline_at)
                    VALUES (?, 2, 'RUNNING', '{"network":"infracture-run"}'::jsonb, NOW(), NOW(), NOW() + INTERVAL '30 minutes')
                    """, scenarioId);
            Long executionId = jdbc.queryForObject("SELECT id FROM executions WHERE scenario_id = ?", Long.class,
                    scenarioId);
            jdbc.update("""
                    INSERT INTO executed_components (execution_id, component_key, name, type, contract_version, profile, parameters)
                    VALUES (?, '11111111-1111-1111-1111-111111111111', 'w-existing', 'WORKER', 1, 'CONSUMER', '{"maxAttempts": 5}'::jsonb)
                    """, executionId);

            Flyway.configure().dataSource(dataSource).load().migrate();

            assertThat(jdbc.queryForObject(
                    "SELECT initial_configuration -> 'parameters' FROM component_template WHERE template_key = 'worker-no-params-key'",
                    String.class)).contains("\"processingMs\": 100", "\"failurePercent\": 0", "\"maxAttempts\": 3");
            assertThat(jdbc.queryForObject(
                    "SELECT initial_configuration -> 'parameters' FROM component_template WHERE template_key = 'worker-custom-delay'",
                    String.class)).contains("\"processingMs\": 500", "\"failurePercent\": 0", "\"maxAttempts\": 3");
            assertThat(jdbc.queryForObject(
                    "SELECT parameters FROM components WHERE name = 'w-existing'",
                    String.class)).contains("\"processingMs\": 100", "\"failurePercent\": 0", "\"maxAttempts\": 5");
            assertThat(jdbc.queryForObject(
                    "SELECT parameters FROM components WHERE name = 'w-null-profile'",
                    String.class)).isEqualTo("{}");
            assertThat(jdbc.queryForObject(
                    "SELECT phase FROM executions WHERE id = ?",
                    String.class, executionId)).isEqualTo("RUNNING");
            assertThat(jdbc.queryForObject(
                    "SELECT parameters FROM executed_components WHERE execution_id = ?",
                    String.class, executionId)).isEqualTo("{\"maxAttempts\": 5}");
        }
    }
}
