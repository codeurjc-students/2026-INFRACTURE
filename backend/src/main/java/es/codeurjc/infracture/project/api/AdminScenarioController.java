package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.application.ScenarioService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/projects/{projectId}/scenarios")
public class AdminScenarioController {

    private final ScenarioService service;
    private final DeletionService deletionService;
    private final ScenarioMapper mapper;

    public AdminScenarioController(ScenarioService service, DeletionService deletionService, ScenarioMapper mapper) {
        this.service = service;
        this.deletionService = deletionService;
        this.mapper = mapper;
    }

    @GetMapping
    public Page<ScenarioDTO> listScenarios(
            @PathVariable Long projectId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size) {
        return service.getAdminScenarios(projectId, PageRequest.of(page, size)).map(mapper::toDTO);
    }

    @GetMapping("/deletions")
    public List<PendingDeletionDTO> getPendingDeletions(@PathVariable Long projectId) {
        return deletionService.getAdminPendingScenarios(projectId).stream()
                .map(mapper::toDTO)
                .toList();
    }

    @GetMapping("/{scenarioId}")
    public ScenarioDTO getScenario(@PathVariable Long projectId, @PathVariable Long scenarioId) {
        return mapper.toDTO(service.getAdminScenario(projectId, scenarioId));
    }

    @GetMapping("/{scenarioId}/graph")
    public PublicScenarioGraphDTO getGraph(@PathVariable Long projectId, @PathVariable Long scenarioId) {
        return mapper.toDTO(service.getAdminGraph(projectId, scenarioId));
    }

    @DeleteMapping("/{scenarioId}")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void deleteScenario(@PathVariable Long projectId, @PathVariable Long scenarioId) {
        deletionService.requestAdminScenarioDeletion(projectId, scenarioId);
    }
}
