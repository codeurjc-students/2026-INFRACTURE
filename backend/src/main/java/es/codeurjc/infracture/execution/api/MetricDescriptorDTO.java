package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricKind;

// Describes how one scraped node metric behaves (cumulative counter vs instantaneous gauge) and its unit.
public record MetricDescriptorDTO(String name, MetricKind kind, String unit) {
}
