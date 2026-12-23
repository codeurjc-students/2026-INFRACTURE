package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectCoverService.CoverImage;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.application.PublicProjectSort;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/public")
public class PublicProjectController {

    private final ProjectService service;
    private final ProjectCoverService coverService;
    private final ProjectMapper mapper;

    public PublicProjectController(ProjectService service, ProjectCoverService coverService, ProjectMapper mapper) {
        this.service = service;
        this.coverService = coverService;
        this.mapper = mapper;
    }

    @GetMapping("/projects")
    public Page<PublicProjectDTO> getPublicProjects(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String author,
            @RequestParam(required = false) @Size(max = 4) List<@NotNull ComponentType> blocks,
            @RequestParam(defaultValue = "recent") String sort) {
        return service
                .getPublicProjects(author, q, blocks, PublicProjectSort.fromValue(sort), PageRequest.of(page, size))
                .map(mapper::toPublicDTO);
    }

    @GetMapping("/projects/{id}")
    public ProjectDTO getPublicProject(@PathVariable Long id) {
        return mapper.toPublicDTO(service.getPublicProject(id));
    }

    @GetMapping("/users/{username}/pinned-projects")
    public List<ProjectDTO> getPinnedProjects(@PathVariable String username) {
        return service.getPublicPinnedProjects(username).stream().map(mapper::toPublicDTO).toList();
    }

    // Revalidate on every read so making a project private or deactivating its owner hides the cover immediately.
    @GetMapping("/projects/{id}/cover")
    public ResponseEntity<byte[]> getPublicCover(@PathVariable Long id) {
        Project project = service.getPublicProject(id);
        CoverImage cover = coverService.read(project)
                .orElseThrow(() -> new NotFoundException("Project cover not found"));
        return ProjectCoverResponses.ok(cover, CacheControl.noCache().cachePrivate());
    }
}
