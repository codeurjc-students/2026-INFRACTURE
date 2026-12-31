package es.codeurjc.infracture.execution.application;

import static es.codeurjc.infracture.execution.application.PlanCompilerTests.DATABASE;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.databaseExecution;
import static es.codeurjc.infracture.execution.application.PlanCompilerTests.execution;
import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ExecutionCredentialsTests {

    private static final String VARIABLE = "INFRACTURE_SECRET_7c2e4a6b8d0f4b1c9e3a5f7b9d1c3e5a";

    private final PlanCompiler compiler = new PlanCompiler(
            List.of(new HttpServiceDriver("image"), new PostgresqlDriver("postgres")), "local", "k6");
    private final ExecutionCredentials credentials = new ExecutionCredentials();

    @Test
    void givesEachNodeAndProxyOneSecretThatEveryCommandOfTheRunRepeats() {
        ExecutionPlan plan = compiler.compile(databaseExecution(12L));

        assertThat(ExecutionCredentials.variable(DATABASE)).isEqualTo(VARIABLE);
        assertThat(credentials.environment(plan))
                .containsOnlyKeys(VARIABLE, ExecutionCredentials.PROXY_TOKEN_VARIABLE)
                .isEqualTo(credentials.environment(compiler.compile(databaseExecution(12L))));
        assertThat(credentials.environment(plan).get(VARIABLE)).matches("[A-Za-z0-9_-]{43}");
        assertThat(credentials.proxyToken(plan)).matches("[A-Za-z0-9_-]{43}")
                .isEqualTo(credentials.environment(plan).get(ExecutionCredentials.PROXY_TOKEN_VARIABLE))
                .isNotEqualTo(credentials.environment(plan).get(VARIABLE));
    }

    @Test
    void changesThePasswordWithTheExecutionAndWithEachBackendStart() {
        ExecutionPlan run12 = compiler.compile(databaseExecution(12L));
        ExecutionPlan run13 = compiler.compile(databaseExecution(13L));
        String first = credentials.environment(run12).get(VARIABLE);
        String firstProxy = credentials.proxyToken(run12);

        assertThat(credentials.environment(run13).get(VARIABLE)).isNotEqualTo(first);
        assertThat(credentials.proxyToken(run13)).isNotEqualTo(firstProxy);
        ExecutionCredentials restarted = new ExecutionCredentials();
        assertThat(restarted.environment(run12).get(VARIABLE)).isNotEqualTo(first);
        assertThat(restarted.proxyToken(run12)).isNotEqualTo(firstProxy);
    }

    @Test
    void neverWritesAPasswordOrProxyTokenIntoThePlanAndNamesNoneWithoutSecretsOrProxy() {
        ExecutionPlan plan = compiler.compile(databaseExecution(12L));

        String json = JsonMapper.builder().build().writeValueAsString(plan);
        assertThat(json)
                .doesNotContain(credentials.environment(plan).get(VARIABLE))
                .doesNotContain(credentials.proxyToken(plan));
        ExecutionPlan standalone = compiler.compile(execution(12L));
        assertThat(credentials.environment(standalone)).isEmpty();
        assertThat(credentials.proxyToken(standalone)).isNull();
    }
}
