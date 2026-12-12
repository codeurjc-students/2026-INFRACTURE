package es.codeurjc.infracture.catalog.api;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface ComponentTemplateMapper {

    default ComponentTemplateDTO toDTO(ComponentTemplate template, ContractCatalog contracts) {
        return new ComponentTemplateDTO(template.getKey(), template.getName(), template.getType(),
                contracts.find(template.getType()).map(this::toDTO).orElse(null),
                toDTO(template.getInitialConfiguration()));
    }

    AdminComponentTemplateDTO toAdminDTO(ComponentTemplate template);

    TemplateContractDTO toDTO(TemplateContract contract);

    ComponentTypeContractDTO toTypeContractDTO(TemplateContract contract);

    ComponentConfigurationDTO toDTO(ComponentConfiguration configuration);

    @Mapping(target = "name", source = "profile")
    @Mapping(target = "seed", expression = "java(toDTO(WorkloadContract.SEED))")
    @Mapping(target = "initialParameters", expression = "java(contract.initialParameters())")
    WorkloadProfileDTO toDTO(WorkloadContract contract);

    WorkloadProfileDTO.ParameterSumDTO toDTO(WorkloadContract.ParameterSumContract sum);

    TemplateContractDTO.ParameterDTO toDTO(ParameterContract parameter);

}
