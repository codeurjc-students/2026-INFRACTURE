package es.codeurjc.infracture.catalog.api;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import java.util.List;

public record ComponentTypeContractDTO(
        ComponentType type,
        int version,
        List<TemplateContractDTO.ProfileDTO> profiles) {
}
