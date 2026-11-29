package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.application.PublicProjectSort;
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
@RequestMapping("/api/v1/public/projects")
public class PublicProjectController {

    private final ProjectService service;
    private final ProjectMapper mapper;

    public PublicProjectController(ProjectService service, ProjectMapper mapper) {
        this.service = service;
        this.mapper = mapper;
    }

    @GetMapping
    public Page<ProjectDTO> getPublicProjects(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String author,
            @RequestParam(defaultValue = "recent") String sort) {
        return service
                .getPublicProjects(author, q, PublicProjectSort.fromValue(sort), PageRequest.of(page, size))
                .map(mapper::toDTO);
    }

    @GetMapping("/{id}")
    public ProjectDTO getPublicProject(@PathVariable Long id) {
        return mapper.toDTO(service.getPublicProject(id));
    }
}
