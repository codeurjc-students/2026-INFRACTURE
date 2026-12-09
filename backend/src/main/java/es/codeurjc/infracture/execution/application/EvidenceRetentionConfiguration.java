package es.codeurjc.infracture.execution.application;

import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

// Publishes the configured evidence retention policy as a standalone bean so read services and the
// scheduled purge share one configuration without coupling execution reads to the purge service.
@Configuration
class EvidenceRetentionConfiguration {

    @Bean
    EvidenceRetentionPolicy evidenceRetentionPolicy(
            @Value("${infracture.execution.retention.logs:7d}") Duration logsRetention,
            @Value("${infracture.execution.retention.events:30d}") Duration eventsRetention,
            @Value("${infracture.execution.retention.metrics:30d}") Duration metricsRetention) {
        return new EvidenceRetentionPolicy(logsRetention, eventsRetention, metricsRetention);
    }
}
