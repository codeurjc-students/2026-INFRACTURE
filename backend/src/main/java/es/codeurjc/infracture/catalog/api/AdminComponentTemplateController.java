package es.codeurjc.infracture.catalog.api;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/component-templates")
public class AdminComponentTemplateController {

    private final ComponentTemplateService service;
    private final ComponentTemplateMapper mapper;

    public AdminComponentTemplateController(
            ComponentTemplateService service,
            ComponentTemplateMapper mapper) {
        this.service = service;
        this.mapper = mapper;
    }

    @GetMapping
    public List<AdminComponentTemplateDTO> listTemplates() {
        return service.getAllTemplates().stream().map(mapper::toAdminDTO).toList();
    }

    @PatchMapping("/{key}")
    public AdminComponentTemplateDTO updateTemplate(
            @PathVariable String key,
            @RequestBody AdminUpdateComponentTemplateDTO request) {
        if (request == null) {
            throw new InvalidDataException("Nothing to update");
        }
        return mapper.toAdminDTO(service.updateTemplate(key, request.name(), request.enabled()));
    }
}
