package es.codeurjc.infracture.catalog.api;

import es.codeurjc.infracture.catalog.domain.ComponentType;

public record AdminComponentTemplateDTO(
        String key,
        String name,
        ComponentType type,
        boolean enabled,
        ComponentConfigurationDTO initialConfiguration) {
}
