package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.project.application.PublicScenarioGraph.PublicComponent;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

// Projects a saved scenario graph onto recognized contract fields only, excluding any unrecognized or sensitive keys.
@org.springframework.stereotype.Component
public class PublicGraphProjector {

    private final ContractCatalog contracts;

    public PublicGraphProjector(ContractCatalog contracts) {
        this.contracts = contracts;
    }

    public PublicScenarioGraph project(Scenario scenario) {
        List<PublicComponent> components = scenario.getComponents().stream()
                .map(this::projectComponent)
                .toList();
        List<Connection> connections = List.copyOf(scenario.getConnections());
        Workload workload = scenario.getWorkload().map(this::projectWorkload).orElse(null);
        return new PublicScenarioGraph(scenario.getRevision(), components, connections, workload);
    }

    private PublicComponent projectComponent(Component component) {
        String savedProfile = component.getConfiguration().profile();
        Optional<ProfileContract> recognizedProfile = savedProfile == null
                ? Optional.empty()
                : contracts.find(component.getType()).flatMap(contract -> contract.profile(savedProfile));
        String profile = recognizedProfile.map(ProfileContract::name).orElse(null);
        Map<String, Integer> parameters = recognizedProfile
                .map(contract -> filterRecognizedParameters(contract.parameters(),
                        component.getConfiguration().parameters()))
                .orElse(Map.of());
        return new PublicComponent(
                component.getKey(),
                component.getTemplateKey(),
                component.getType(),
                component.getName(),
                component.getPositionX(),
                component.getPositionY(),
                profile,
                parameters);
    }

    private Workload projectWorkload(Workload workload) {
        Optional<WorkloadContract> recognizedContract = workload.profile() == null
                ? Optional.empty()
                : contracts.workload(workload.profile());
        String profile = recognizedContract.map(WorkloadContract::profile).orElse(null);
        Map<String, Integer> parameters = recognizedContract
                .map(contract -> filterRecognizedParameters(contract.parameters(), workload.parameters()))
                .orElse(Map.of());
        return new Workload(workload.targetKey(), profile, parameters, workload.seed(),
                workload.positionX(), workload.positionY());
    }

    private static Map<String, Integer> filterRecognizedParameters(
            List<ParameterContract> recognized, Map<String, Integer> saved) {
        Map<String, Integer> projected = new LinkedHashMap<>();
        for (ParameterContract parameter : recognized) {
            Integer value = saved.get(parameter.name());
            if (value != null) {
                projected.put(parameter.name(), value);
            }
        }
        return Collections.unmodifiableMap(projected);
    }
}
