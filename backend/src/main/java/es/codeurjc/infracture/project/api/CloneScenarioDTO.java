package es.codeurjc.infracture.project.api;

import com.fasterxml.jackson.annotation.JsonAnySetter;

public record CloneScenarioDTO(
        Long targetProjectId,
        String newProjectName,
        String newProjectDescription,
        String name,
        String description) {

    @JsonAnySetter
    public void rejectUnknownField(String field, Object value) {
        throw new IllegalArgumentException("Unexpected clone field: " + field);
    }
}
