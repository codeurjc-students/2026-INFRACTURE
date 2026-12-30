package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.domain.FaultKind;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

public record RequestFaultDTO(
        @NotNull FaultKind kind,
        @NotNull @Valid FaultTargetDTO target) {
}
