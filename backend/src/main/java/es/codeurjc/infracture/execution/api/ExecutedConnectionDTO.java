package es.codeurjc.infracture.execution.api;

import java.util.UUID;

// One frozen connection between two executed components of an execution snapshot.
public record ExecutedConnectionDTO(UUID sourceKey, String port, UUID targetKey) {
}
