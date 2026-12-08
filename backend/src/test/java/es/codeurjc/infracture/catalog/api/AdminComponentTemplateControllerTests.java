package es.codeurjc.infracture.catalog.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mapstruct.factory.Mappers;

class AdminComponentTemplateControllerTests {

    private final ComponentTemplateService service = mock(ComponentTemplateService.class);
    private final ComponentTemplateMapper mapper = Mappers.getMapper(ComponentTemplateMapper.class);
    private final ContractCatalog contracts = ContractCatalogs.standard();
    private final AdminComponentTemplateController controller = new AdminComponentTemplateController(service, mapper);
    private final ComponentContractController contractController = new ComponentContractController(contracts, mapper);

    @Test
    void listsSystemTemplatesWithoutDuplicatingContracts() {
        ComponentTemplate worker = new ComponentTemplate("worker", "Worker", ComponentType.WORKER, false,
                new ComponentConfiguration("CONSUMER",
                        Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3)));
        when(service.getAllTemplates()).thenReturn(List.of(worker));

        List<AdminComponentTemplateDTO> result = controller.listTemplates();

        assertThat(result).containsExactly(new AdminComponentTemplateDTO(
                "worker",
                "Worker",
                ComponentType.WORKER,
                false,
                new ComponentConfigurationDTO("CONSUMER",
                        Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3))));
    }

    @Test
    void updatesTemplateAndRejectsNullPayload() {
        ComponentTemplate updated = new ComponentTemplate("redis", "Cache", ComponentType.REDIS, false,
                new ComponentConfiguration("DEFAULT", Map.of()));
        when(service.updateTemplate("redis", "Cache", false)).thenReturn(updated);

        AdminComponentTemplateDTO dto = controller.updateTemplate(
                "redis", new AdminUpdateComponentTemplateDTO("Cache", false));

        assertThat(dto).isEqualTo(new AdminComponentTemplateDTO(
                "redis", "Cache", ComponentType.REDIS, false, new ComponentConfigurationDTO("DEFAULT", Map.of())));

        assertThatThrownBy(() -> controller.updateTemplate("redis", null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Nothing to update");
    }

    @Test
    void returnsAllRecognizedContractsInComponentTypeOrder() {
        List<ComponentTypeContractDTO> result = contractController.getComponentContracts();

        assertThat(result).extracting(ComponentTypeContractDTO::type)
                .containsExactly(ComponentType.values());
        assertThat(result.getFirst().profiles()).isNotEmpty();
    }
}
