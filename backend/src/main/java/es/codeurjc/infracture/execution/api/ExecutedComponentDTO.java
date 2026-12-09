package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.application.ComponentStatus;
import java.util.Map;
import java.util.UUID;

// Frozen node snapshot with what the backend last saw while events are retained.
// status and response are null until the backend has seen the running node, or after events expire.
public record ExecutedComponentDTO(
        UUID key,
        String name,
        ComponentType type,
        int contractVersion,
        String profile,
        Map<String, Integer> parameters,
        ComponentStatus status,
        String response) {
}
