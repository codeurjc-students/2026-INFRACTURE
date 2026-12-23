package es.codeurjc.infracture.project.domain;

// A published project as a search finds it. The scenario to show may not be its cover, and is null when it has none.
public record PublicProject(Project project, Long scenarioId, String scenarioName) {
}
