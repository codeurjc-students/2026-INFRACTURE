package es.codeurjc.infracture.project.api;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

public record PublicProjectDTO(
        @JsonUnwrapped ProjectDTO project,
        ShownScenarioDTO shownScenario,
        long recentStarCount) {

    public record ShownScenarioDTO(
            Long id,
            String name) {
    }
}
