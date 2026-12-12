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
                "SELECT (initial_configuration -> 'parameters' ->> 'concurrency')::int FROM component_template WHERE template_key = 'worker'",
                Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'failurePercent')::int FROM component_template WHERE template_key = 'worker'",
                Integer.class)).isEqualTo(0);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'maxAttempts')::int FROM component_template WHERE template_key = 'worker'",
                Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'responseJitterMs')::int FROM component_template WHERE template_key = 'http-service'",
                Integer.class)).isEqualTo(0);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'maxConcurrentRequests')::int FROM component_template WHERE template_key = 'http-service'",
                Integer.class)).isEqualTo(20);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'errorRatePercent')::int FROM component_template WHERE template_key = 'http-service'",
                Integer.class)).isEqualTo(0);
        assertThat(jdbc.queryForObject(
                "SELECT (initial_configuration -> 'parameters' ->> 'queryDelayMs')::int FROM component_template WHERE template_key = 'postgresql'",
                Integer.class)).isEqualTo(0);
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
                    String.class)).contains("\"processingMs\": 100", "\"concurrency\": 1", "\"failurePercent\": 0",
                            "\"maxAttempts\": 3");
            assertThat(jdbc.queryForObject(
                    "SELECT initial_configuration -> 'parameters' FROM component_template WHERE template_key = 'worker-custom-delay'",
                    String.class)).contains("\"processingMs\": 500", "\"concurrency\": 1", "\"failurePercent\": 0",
                            "\"maxAttempts\": 3");
            assertThat(jdbc.queryForObject(
                    "SELECT parameters FROM components WHERE name = 'w-existing'",
                    String.class)).contains("\"processingMs\": 100", "\"concurrency\": 1", "\"failurePercent\": 0",
                            "\"maxAttempts\": 5");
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

    @Test
    void backfillsSixTypeContractMatrixDefaultsPreservingUserValuesAndHistoricalSnapshots() {
        try (PostgreSQLContainer fresh = new PostgreSQLContainer("postgres:18.7-alpine")) {
            fresh.start();
            var dataSource = new DriverManagerDataSource(fresh.getJdbcUrl(), fresh.getUsername(), fresh.getPassword());
            var jdbc = new JdbcTemplate(dataSource);

            Flyway.configure().dataSource(dataSource).target("30").load().migrate();

            jdbc.update("""
                    INSERT INTO users (username, encoded_password, email, display_name, role, active, created_at, updated_at)
                    VALUES ('bob', 'hash', 'bob@example.test', 'Bob', 'USER', true, NOW(), NOW())
                    """);
            Long userId = jdbc.queryForObject("SELECT id FROM users WHERE username = 'bob'", Long.class);
            jdbc.update(
                    "INSERT INTO projects (owner_id, name, created_at, updated_at) VALUES (?, 'Matrix', NOW(), NOW())",
                    userId);
            Long projectId = jdbc.queryForObject("SELECT id FROM projects WHERE name = 'Matrix'", Long.class);
            jdbc.update(
                    "INSERT INTO scenarios (project_id, name, revision, created_at, updated_at) VALUES (?, 'PreV31', 2, NOW(), NOW())",
                    projectId);
            Long scenarioId = jdbc.queryForObject("SELECT id FROM scenarios WHERE name = 'PreV31'", Long.class);
            jdbc.update("""
                    INSERT INTO components (scenario_id, component_key, template_key, type, name, position_x, position_y, profile, parameters)
                    VALUES
                        (?, '11111111-1111-1111-1111-111111111111', 'http-service', 'HTTP_SERVICE', 'api-stateless', 0, 0, 'STATELESS', '{"responseDelayMs": 250}'::jsonb),
                        (?, '22222222-2222-2222-2222-222222222222', 'http-service', 'HTTP_SERVICE', 'api-cache', 0, 0, 'CACHE_ASIDE', '{"responseDelayMs": 50}'::jsonb),
                        (?, '33333333-3333-3333-3333-333333333333', 'http-service', 'HTTP_SERVICE', 'api-gw', 0, 0, 'DOWNSTREAM_HTTP', '{"responseDelayMs": 10}'::jsonb),
                        (?, '44444444-4444-4444-4444-444444444444', 'postgresql', 'POSTGRESQL', 'db-main', 0, 0, 'DEFAULT', '{}'::jsonb),
                        (?, '55555555-5555-5555-5555-555555555555', 'worker', 'WORKER', 'w-main', 0, 0, 'CONSUMER', '{"processingMs": 400, "failurePercent": 10, "maxAttempts": 4}'::jsonb)
                    """, scenarioId, scenarioId, scenarioId, scenarioId, scenarioId);
            jdbc.update("""
                    INSERT INTO executions (scenario_id, scenario_revision, phase, outcome, released_at, plan, created_at, updated_at, deadline_at)
                    VALUES (?, 2, 'RELEASED', 'COMPLETED', NOW(), '{"network":"infracture-run"}'::jsonb, NOW(), NOW(), NOW() + INTERVAL '30 minutes')
                    """, scenarioId);
            Long executionId = jdbc.queryForObject("SELECT id FROM executions WHERE scenario_id = ?", Long.class,
                    scenarioId);
            jdbc.update("""
                    INSERT INTO executed_components (execution_id, component_key, name, type, contract_version, profile, parameters)
                    VALUES (?, '11111111-1111-1111-1111-111111111111', 'api-stateless', 'HTTP_SERVICE', 1, 'STATELESS', '{"responseDelayMs": 250}'::jsonb)
                    """, executionId);

            Flyway.configure().dataSource(dataSource).load().migrate();

            assertThat(
                    jdbc.queryForObject("SELECT parameters FROM components WHERE name = 'api-stateless'", String.class))
                    .contains("\"responseDelayMs\": 250", "\"responseJitterMs\": 0", "\"maxConcurrentRequests\": 20",
                            "\"errorRatePercent\": 0")
                    .doesNotContain("cacheTtlSeconds", "downstreamTimeoutMs");
            assertThat(jdbc.queryForObject("SELECT parameters FROM components WHERE name = 'api-cache'", String.class))
                    .contains("\"responseDelayMs\": 50", "\"cacheTtlSeconds\": 60", "\"maxConcurrentRequests\": 20");
            assertThat(jdbc.queryForObject("SELECT parameters FROM components WHERE name = 'api-gw'", String.class))
                    .contains("\"responseDelayMs\": 10", "\"downstreamTimeoutMs\": 3000",
                            "\"maxConcurrentRequests\": 20");
            assertThat(jdbc.queryForObject("SELECT parameters FROM components WHERE name = 'db-main'", String.class))
                    .contains("\"queryDelayMs\": 0");
            assertThat(jdbc.queryForObject("SELECT parameters FROM components WHERE name = 'w-main'", String.class))
                    .contains("\"processingMs\": 400", "\"concurrency\": 1", "\"failurePercent\": 10",
                            "\"maxAttempts\": 4");
            assertThat(jdbc.queryForObject("SELECT parameters FROM executed_components WHERE execution_id = ?",
                    String.class, executionId)).isEqualTo("{\"responseDelayMs\": 250}");
        }
    }
}
