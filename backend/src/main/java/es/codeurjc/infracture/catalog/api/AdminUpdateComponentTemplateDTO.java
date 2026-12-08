package es.codeurjc.infracture.catalog.api;

import com.fasterxml.jackson.annotation.JsonAnySetter;

public record AdminUpdateComponentTemplateDTO(String name, Boolean enabled) {

    @JsonAnySetter
    public void rejectUnknownField(String name, Object value) {
        throw new IllegalArgumentException("Unexpected template field: " + name);
    }
}
