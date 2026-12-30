package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultKind;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import java.time.Instant;

public record FaultActionDTO(
        Long id,
        FaultKind kind,
        FaultTargetDTO target,
        FaultStatus status,
        Instant requestedAt,
        Instant startedAt,
        Instant endedAt,
        String failureReason) {

    public static FaultActionDTO from(FaultAction fault) {
        return new FaultActionDTO(
                fault.getId(),
                fault.getKind(),
                new FaultTargetDTO(fault.getTargetKind(), fault.getTargetKey()),
                fault.getStatus(),
                fault.getRequestedAt(),
                fault.getStartedAt(),
                fault.getEndedAt(),
                fault.getFailureReason());
    }
}
