package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import java.util.Collection;
import org.springframework.context.ApplicationContext;

// Test-only bridge so API system tests can inspect derived runtime secrets without widening production visibility.
public final class ExecutionSecretLookup {

    private ExecutionSecretLookup() {
    }

    public static Collection<String> secretsOf(ApplicationContext context, ExecutionPlan plan) {
        return context.getBean(ExecutionCredentials.class).environment(plan).values();
    }
}
