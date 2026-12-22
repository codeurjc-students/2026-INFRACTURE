package es.codeurjc.infracture.project.api;

import static org.springframework.web.servlet.support.ServletUriComponentsBuilder.fromCurrentRequest;

import es.codeurjc.infracture.project.application.DeletionService;
import es.codeurjc.infracture.project.application.ProjectCoverService;
import es.codeurjc.infracture.project.application.ProjectCoverService.CoverImage;
import es.codeurjc.infracture.project.application.ProjectService;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.security.AuthenticatedUser;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.net.URI;
import java.security.Principal;
import java.time.Duration;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/projects")
public class ProjectController {

    private final ProjectService service;
    private final ProjectCoverService coverService;
    private final DeletionService deletionService;
    private final ProjectMapper mapper;

    public ProjectController(ProjectService service, ProjectCoverService coverService,
            DeletionService deletionService, ProjectMapper mapper) {
        this.service = service;
        this.coverService = coverService;
        this.deletionService = deletionService;
        this.mapper = mapper;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ResponseEntity<ProjectDTO> createProject(@RequestBody SaveProjectDTO projectDTO, Principal principal) {
        Project project = service.createProject(principal.getName(), projectDTO.name(), projectDTO.description());
        URI location = fromCurrentRequest().path("/{id}").buildAndExpand(project.getId()).toUri();

        return ResponseEntity.created(location).body(mapper.toDTO(project));
    }

    @GetMapping
    public Page<ProjectDTO> getOwnProjects(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            Principal principal) {
        return service
                .getOwnProjects(principal.getName(), PageRequest.of(page, size))
                .map(mapper::toDTO);
    }

    @GetMapping("/{id}")
    public ProjectDTO getOwnProject(@PathVariable Long id, Principal principal) {
        return mapper.toDTO(service.getOwnProject(principal.getName(), id));
    }

    @PutMapping("/{id}")
    public ProjectDTO updateProject(
            @PathVariable Long id,
            @RequestBody SaveProjectDTO projectDTO,
            Principal principal) {
        Project project = service.updateProject(principal.getName(), id, projectDTO.name(), projectDTO.description());
        return mapper.toDTO(project);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void deleteProject(@PathVariable Long id, @AuthenticationPrincipal AuthenticatedUser user) {
        deletionService.requestProjectDeletion(user.getId(), id);
    }

    @GetMapping("/deletions")
    public List<PendingDeletionDTO> getProjectDeletions(Principal principal) {
        return deletionService.getPendingProjects(principal.getName()).stream().map(mapper::toDTO).toList();
    }

    @GetMapping("/pinned")
    public List<ProjectDTO> getPinnedProjects(@AuthenticationPrincipal AuthenticatedUser user) {
        return service.getPinnedProjects(user.getId()).stream().map(mapper::toDTO).toList();
    }

    @PutMapping("/pinned")
    public List<ProjectDTO> pinProjects(@RequestBody PinProjectsDTO pinned,
            @AuthenticationPrincipal AuthenticatedUser user) {
        return service.pinProjects(user.getId(), pinned.projectIds()).stream().map(mapper::toDTO).toList();
    }

    @PutMapping("/{id}/visibility")
    public ProjectDTO changeVisibility(
            @PathVariable Long id,
            @RequestBody ChangeProjectVisibilityDTO visibilityDTO,
            Principal principal) {
        Project project = service.changeVisibility(principal.getName(), id, visibilityDTO.visibility());
        return mapper.toDTO(project);
    }

    @PutMapping("/{id}/cover-scenario")
    public ProjectDTO selectCoverScenario(
            @PathVariable Long id,
            @RequestBody SelectCoverScenarioDTO selectionDTO,
            Principal principal) {
        Project project = coverService.selectCoverScenario(principal.getName(), id, selectionDTO.scenarioId());
        return mapper.toDTO(project);
    }

    // The coverUrl of ProjectDTO carries the image version: a request for the current version never changes,
    // so the browser may keep it privately; any other request is revalidated.
    @GetMapping("/{id}/cover")
    public ResponseEntity<byte[]> getOwnCover(
            @PathVariable Long id,
            @RequestParam(name = "v", required = false) String version,
            Principal principal) {
        Project project = service.getOwnProject(principal.getName(), id);
        CoverImage cover = coverService.read(project)
                .orElseThrow(() -> new NotFoundException("Project has no cover"));
        CacheControl cache = cover.version().equals(version)
                ? CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable()
                : CacheControl.noCache().cachePrivate();
        return ProjectCoverResponses.ok(cover, cache);
    }

}
