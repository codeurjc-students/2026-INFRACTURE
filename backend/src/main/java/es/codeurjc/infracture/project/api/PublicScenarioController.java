package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.ScenarioService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/public/projects/{projectId}/scenarios")
public class PublicScenarioController {

    private final ScenarioService service;
    private final ScenarioMapper mapper;

    public PublicScenarioController(ScenarioService service, ScenarioMapper mapper) {
        this.service = service;
        this.mapper = mapper;
    }

    @GetMapping
    public Page<ScenarioDTO> getPublicScenarios(
            @PathVariable Long projectId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size) {
        return service.getPublicScenarios(projectId, PageRequest.of(page, size)).map(mapper::toDTO);
    }

    @GetMapping("/{scenarioId}")
    public ScenarioDTO getPublicScenario(@PathVariable Long projectId, @PathVariable Long scenarioId) {
        return mapper.toDTO(service.getPublicScenario(projectId, scenarioId));
    }

    @GetMapping("/{scenarioId}/graph")
    public PublicScenarioGraphDTO getPublicGraph(@PathVariable Long projectId, @PathVariable Long scenarioId) {
        return mapper.toDTO(service.getPublicGraph(projectId, scenarioId));
    }
}
