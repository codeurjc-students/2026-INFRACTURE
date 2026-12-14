package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.List;

// A whole project to create at once. The first scenario represents it on the cover.
public record ProjectDraft(String name, String description, ProjectVisibility visibility,
        List<ScenarioDraft> scenarios) {

    public record ScenarioDraft(String name, String description, List<ComponentDraft> components,
            List<Connection> connections, Workload workload) {
    }
}
