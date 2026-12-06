package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectCoverService.CoverImage;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.application.PublicProjectSort;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/public/projects")
public class PublicProjectController {

    private final ProjectService service;
    private final ProjectCoverService coverService;
    private final ProjectMapper mapper;

    public PublicProjectController(ProjectService service, ProjectCoverService coverService, ProjectMapper mapper) {
        this.service = service;
        this.coverService = coverService;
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
                .map(mapper::toPublicDTO);
    }

    @GetMapping("/{id}")
    public ProjectDTO getPublicProject(@PathVariable Long id) {
        return mapper.toPublicDTO(service.getPublicProject(id));
    }

    // Revalidate on every read so making a project private or deactivating its owner hides the cover immediately.
    @GetMapping("/{id}/cover")
    public ResponseEntity<byte[]> getPublicCover(@PathVariable Long id) {
        Project project = service.getPublicProject(id);
        CoverImage cover = coverService.read(project)
                .orElseThrow(() -> new NotFoundException("Project cover not found"));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noCache().cachePrivate())
                .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                .header("X-Content-Type-Options", "nosniff")
                .contentType(MediaType.parseMediaType(cover.image().contentType()))
                .body(cover.image().content());
    }
}
