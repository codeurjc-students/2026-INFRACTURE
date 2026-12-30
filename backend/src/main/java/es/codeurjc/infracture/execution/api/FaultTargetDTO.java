package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.domain.FaultTargetKind;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record FaultTargetDTO(
        @NotNull FaultTargetKind kind,
        @NotBlank String key) {
}
