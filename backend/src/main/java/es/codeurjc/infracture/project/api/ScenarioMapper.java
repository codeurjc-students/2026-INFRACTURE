package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.PublicScenarioGraph;
import es.codeurjc.infracture.project.application.PublicScenarioGraph.PublicComponent;
import es.codeurjc.infracture.project.application.ScenarioGraph;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.ValidationIssue;
import es.codeurjc.infracture.project.domain.Workload;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface ScenarioMapper {

    ScenarioDTO toDTO(Scenario scenario);

    ValidationIssueDTO toDTO(ValidationIssue issue);

    PendingDeletionDTO toDTO(PendingDeletion deletion);

    @Mapping(target = "revision", source = "scenario.revision")
    @Mapping(target = "components", source = "scenario.components")
    @Mapping(target = "connections", source = "scenario.connections")
    @Mapping(target = "workload", expression = "java(toDTO(graph.scenario().getWorkload().orElse(null)))")
    ScenarioGraphDTO toDTO(ScenarioGraph graph);

    PublicScenarioGraphDTO toDTO(PublicScenarioGraph graph);

    @Mapping(target = "position.x", source = "positionX")
    @Mapping(target = "position.y", source = "positionY")
    ComponentDTO toDTO(PublicComponent component);

    // Written by hand: MapStruct would turn a missing position into 0,0.
    default WorkloadDTO toDTO(Workload workload) {
        if (workload == null) {
            return null;
        }
        PositionDTO position = workload.positionX() == null
                ? null
                : new PositionDTO(workload.positionX(), workload.positionY());
        return new WorkloadDTO(workload.targetKey(), workload.profile(), workload.parameters(), workload.seed(),
                position);
    }

    default Workload toWorkload(WorkloadDTO workload) {
        if (workload == null) {
            return null;
        }
        PositionDTO position = workload.position();
        return new Workload(workload.targetKey(), workload.profile(), workload.parameters(), workload.seed(),
                position == null ? null : position.x(), position == null ? null : position.y());
    }

    @Mapping(target = "position.x", source = "positionX")
    @Mapping(target = "position.y", source = "positionY")
    @Mapping(target = "profile", source = "configuration.profile")
    @Mapping(target = "parameters", source = "configuration.parameters")
    ComponentDTO toDTO(Component component);

    @Mapping(target = "positionX", source = "position.x")
    @Mapping(target = "positionY", source = "position.y")
    @Mapping(target = "configuration.profile", source = "profile")
    @Mapping(target = "configuration.parameters", source = "parameters")
    ComponentDraft toDraft(SaveComponentDTO component);

    Connection toConnection(ConnectionDTO connection);
}
