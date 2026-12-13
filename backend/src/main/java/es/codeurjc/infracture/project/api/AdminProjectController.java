package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.AdminProjectSort;
import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectCoverService.CoverImage;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/projects")
public class AdminProjectController {

    private final ProjectService service;
    private final ProjectCoverService coverService;
    private final DeletionService deletionService;
    private final ProjectMapper mapper;

    public AdminProjectController(ProjectService service, ProjectCoverService coverService,
            DeletionService deletionService, ProjectMapper mapper) {
        this.service = service;
        this.coverService = coverService;
        this.deletionService = deletionService;
        this.mapper = mapper;
    }

    @GetMapping
    public Page<AdminProjectDTO> listProjects(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) ProjectVisibility visibility,
            @RequestParam(defaultValue = "recent") String sort) {
        return service
                .searchAdminProjects(q, visibility, AdminProjectSort.fromValue(sort), PageRequest.of(page, size))
                .map(mapper::toAdminDTO);
    }

    @GetMapping("/deletions")
    public List<AdminPendingProjectDeletionDTO> getPendingDeletions() {
        return deletionService.getAdminPendingProjects().stream()
                .map(mapper::toDTO)
                .toList();
    }

    @GetMapping("/{projectId}")
    public AdminProjectDTO getProject(@PathVariable Long projectId) {
        return mapper.toAdminDTO(service.getAdminProject(projectId));
    }

    // Revalidate on every read so private covers of other accounts are never cached long-term in the browser.
    @GetMapping("/{projectId}/cover")
    public ResponseEntity<byte[]> getCover(@PathVariable Long projectId) {
        Project project = service.getAdminProject(projectId);
        CoverImage cover = coverService.read(project)
                .orElseThrow(() -> new NotFoundException("Project has no cover"));
        return ProjectCoverResponses.ok(cover, CacheControl.noCache().cachePrivate());
    }

    @PostMapping("/{projectId}/unpublish")
    public AdminProjectDTO unpublishProject(@PathVariable Long projectId) {
        return mapper.toAdminDTO(service.unpublishAsAdmin(projectId));
    }

    @DeleteMapping("/{projectId}")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void deleteProject(@PathVariable Long projectId) {
        deletionService.requestAdminProjectDeletion(projectId);
    }
}
