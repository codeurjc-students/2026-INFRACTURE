package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.application.EvidenceRetentionPolicy;
import es.codeurjc.infracture.execution.application.ExecutionView;
import es.codeurjc.infracture.execution.application.ExecutionView.Node;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.Execution;
import java.util.ArrayList;
import java.util.List;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface ExecutionMapper {

    // Joins the frozen nodes with what the backend last saw of each one, plus frozen connections and retention.
    default ExecutionDTO toDTO(ExecutionView view) {
        Execution execution = view.execution();
        List<ExecutedComponentDTO> components = new ArrayList<>();
        for (ExecutedComponent component : execution.getComponents()) {
            Node seen = view.node(component.getKey());
            components.add(new ExecutedComponentDTO(
                    component.getKey(),
                    component.getName(),
                    component.getType(),
                    component.getContractVersion(),
                    component.getProfile(),
                    component.getParameters(),
                    seen.status(),
                    seen.response()));
        }
        List<ExecutedConnectionDTO> connections = execution.getConnections().stream()
                .map(connection -> new ExecutedConnectionDTO(
                        connection.sourceKey(), connection.port(), connection.targetKey()))
                .toList();
        List<FaultActionDTO> faults = view.faults().stream()
                .map(FaultActionDTO::from)
                .toList();
        EvidenceRetentionPolicy policy = view.retention();
        ExecutionEvidenceDTO evidence = new ExecutionEvidenceDTO(
                new ExecutionEvidenceDTO.Category(policy.logsDays(), execution.getLogsPurgedAt()),
                new ExecutionEvidenceDTO.Category(policy.eventsDays(), execution.getEventsPurgedAt()),
                new ExecutionEvidenceDTO.Category(policy.metricsDays(), execution.getMetricsPurgedAt()));
        return toDTO(execution, components, connections, faults, view.secondsLeft(), view.recoverySecondsLeft(),
                evidence);
    }

    @Mapping(target = "projectId", source = "execution.scenario.project.id")
    @Mapping(target = "scenarioId", source = "execution.scenario.id")
    @Mapping(target = "scenarioName", expression = "java(execution.getEffectiveScenarioName())")
    @Mapping(target = "components", source = "components")
    @Mapping(target = "connections", source = "connections")
    @Mapping(target = "faults", source = "faults")
    @Mapping(target = "secondsLeft", source = "secondsLeft")
    @Mapping(target = "recoverySecondsLeft", source = "recoverySecondsLeft")
    @Mapping(target = "evidence", source = "evidence")
    ExecutionDTO toDTO(
            Execution execution,
            List<ExecutedComponentDTO> components,
            List<ExecutedConnectionDTO> connections,
            List<FaultActionDTO> faults,
            Long secondsLeft,
            Long recoverySecondsLeft,
            ExecutionEvidenceDTO evidence);

    @Mapping(target = "projectId", source = "scenario.project.id")
    @Mapping(target = "projectName", source = "scenario.project.name")
    @Mapping(target = "scenarioId", source = "scenario.id")
    @Mapping(target = "scenarioName", expression = "java(execution.getEffectiveScenarioName())")
    ExecutionSummaryDTO toSummaryDTO(Execution execution);
}
