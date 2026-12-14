package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.project.application.ProjectDraft.ScenarioDraft;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import java.time.Clock;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

// Creates a project with its scenarios and graphs in one transaction, so a failure leaves nothing half made.
// The cover image is not generated here: the caller asks for it after the commit, because it writes to the
// image storage.
@Service
public class ProjectImporter {

    private final ProjectRepository projectRepository;
    private final ScenarioRepository scenarioRepository;
    private final UserService userService;
    private final ComponentTemplateService templateService;
    private final Clock clock;

    public ProjectImporter(ProjectRepository projectRepository, ScenarioRepository scenarioRepository,
            UserService userService, ComponentTemplateService templateService, Clock clock) {
        this.projectRepository = projectRepository;
        this.scenarioRepository = scenarioRepository;
        this.userService = userService;
        this.templateService = templateService;
        this.clock = clock;
    }

    @Transactional
    public Project create(Long ownerId, ProjectDraft draft) {
        Project project = projectRepository.save(
                new Project(userService.requireActiveLockedUser(ownerId), draft.name(), draft.description()));
        // Lists show the newest first, so the last scenario goes in first.
        Long coverScenarioId = null;
        for (ScenarioDraft scenario : draft.scenarios().reversed()) {
            coverScenarioId = create(project, scenario).getId();
        }
        project.selectCoverScenario(coverScenarioId);
        if (draft.visibility() == ProjectVisibility.PUBLIC) {
            project.publish(clock.instant());
        }
        return projectRepository.saveAndFlush(project);
    }

    private Scenario create(Project project, ScenarioDraft draft) {
        Scenario scenario = new Scenario(project, draft.name(), draft.description());
        Set<String> templateKeys = draft.components().stream().map(ComponentDraft::templateKey)
                .collect(Collectors.toSet());
        scenario.replaceGraph(scenario.getRevision(), draft.components(), draft.connections(), draft.workload(),
                templateService.getTemplatesByKey(templateKeys));
        return scenarioRepository.saveAndFlush(scenario);
    }
}
