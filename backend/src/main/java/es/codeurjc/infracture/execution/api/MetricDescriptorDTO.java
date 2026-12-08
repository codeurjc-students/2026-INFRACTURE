package es.codeurjc.infracture.execution.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricKind;
import java.util.UUID;

// Describes how one scraped node metric behaves (cumulative counter vs instantaneous gauge), its unit, and the
// optional target component it reports on (such as a Load Balancer backend).
public record MetricDescriptorDTO(
        String name,
        MetricKind kind,
        String unit,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID subject,
        @JsonInclude(JsonInclude.Include.NON_NULL) String subjectLabel) {
}
