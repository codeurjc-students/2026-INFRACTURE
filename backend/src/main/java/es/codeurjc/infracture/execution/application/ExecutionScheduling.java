package es.codeurjc.infracture.execution.application;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

// Disabled in tests that drive the reconciler and deletions manually.
@Configuration
@EnableScheduling
@ConditionalOnProperty(name = "infracture.execution.reconciler.enabled", havingValue = "true", matchIfMissing = true)
class ExecutionScheduling {
}
