package es.codeurjc.infracture.project.api;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import es.codeurjc.infracture.project.domain.ProjectVisibility;

public record ChangeProjectVisibilityDTO(ProjectVisibility visibility) {

    @JsonAnySetter
    public void rejectUnknownField(String name, Object value) {
        throw new IllegalArgumentException("Unexpected project visibility field: " + name);
    }
}
