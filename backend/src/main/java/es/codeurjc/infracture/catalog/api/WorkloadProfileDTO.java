package es.codeurjc.infracture.catalog.api;

import es.codeurjc.infracture.catalog.api.TemplateContractDTO.ParameterDTO;
import es.codeurjc.infracture.catalog.domain.Capability;
import java.util.List;
import java.util.Map;

// A load profile: its contract version, integer parameters with limits, the seed's range, the capabilities
// its target must offer, the values a new load starts with, and any cross-field sum rules.
public record WorkloadProfileDTO(String name, int version, List<ParameterDTO> parameters, ParameterDTO seed,
        List<Capability> requires, Map<String, Integer> initialParameters, List<ParameterSumDTO> parameterSums) {

    public record ParameterSumDTO(List<String> fields, int target) {
    }
}
