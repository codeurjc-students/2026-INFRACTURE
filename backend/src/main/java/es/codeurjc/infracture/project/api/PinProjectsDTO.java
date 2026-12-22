package es.codeurjc.infracture.project.api;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import java.util.List;

public record PinProjectsDTO(List<Long> projectIds) {

    @JsonAnySetter
    public void rejectUnknownField(String name, Object value) {
        throw new IllegalArgumentException("Unexpected pinned projects field: " + name);
    }
}
