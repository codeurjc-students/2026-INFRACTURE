package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.application.FaultService;
import es.codeurjc.infracture.security.AuthenticatedUser;
import jakarta.validation.Valid;
import java.security.Principal;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/faults")
public class FaultController {

    private final FaultService service;

    public FaultController(FaultService service) {
        this.service = service;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.ACCEPTED)
    public FaultActionDTO request(
            @PathVariable Long projectId,
            @PathVariable Long scenarioId,
            @PathVariable Long executionId,
            @Valid @RequestBody RequestFaultDTO request,
            @AuthenticationPrincipal AuthenticatedUser user) {
        return FaultActionDTO.from(service.requestFault(
                user.getId(),
                user.getUsername(),
                projectId,
                scenarioId,
                executionId,
                request.kind(),
                request.target().kind(),
                request.target().key()));
    }

    @PostMapping("/{faultId}/end")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public FaultActionDTO end(
            @PathVariable Long projectId,
            @PathVariable Long scenarioId,
            @PathVariable Long executionId,
            @PathVariable Long faultId,
            Principal principal) {
        return FaultActionDTO.from(service.endFault(
                principal.getName(), projectId, scenarioId, executionId, faultId));
    }
}
