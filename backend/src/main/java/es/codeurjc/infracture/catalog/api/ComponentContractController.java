package es.codeurjc.infracture.catalog.api;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

// The recognized component contracts, one per supported type.
@RestController
@RequestMapping("/api/v1/component-contracts")
public class ComponentContractController {

    private final ContractCatalog contracts;
    private final ComponentTemplateMapper mapper;

    public ComponentContractController(ContractCatalog contracts, ComponentTemplateMapper mapper) {
        this.contracts = contracts;
        this.mapper = mapper;
    }

    @GetMapping
    public List<ComponentTypeContractDTO> getComponentContracts() {
        return contracts.contracts().stream().map(mapper::toTypeContractDTO).toList();
    }
}
