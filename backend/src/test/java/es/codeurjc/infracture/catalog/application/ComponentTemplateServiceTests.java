package es.codeurjc.infracture.catalog.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.persistence.ComponentTemplateRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

class ComponentTemplateServiceTests {

    private final ComponentTemplateRepository repository = mock(ComponentTemplateRepository.class);
    private final ComponentTemplateService service = new ComponentTemplateService(repository);

    @Test
    void returnsEmptyPageWithoutATypeFilter() {
        Pageable pageable = PageRequest.of(0, 10);
        Page<ComponentTemplate> result = Page.empty(pageable);
        when(repository.findAllByEnabledTrueAndNameContainingIgnoreCaseOrderByNameAscKeyAsc("", pageable))
                .thenReturn(result);

        assertThat(service.getEnabledTemplates(pageable, "   ", null)).isSameAs(result);
    }

    @Test
    void trimsSearchAndReturnsPageForRequestedType() {
        Pageable pageable = PageRequest.of(0, 10);
        ComponentTemplate redis = new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                new ComponentConfiguration("DEFAULT", Map.of()));
        Page<ComponentTemplate> result = new PageImpl<>(List.of(redis), pageable, 1);
        when(repository.findAllByEnabledTrueAndTypeAndNameContainingIgnoreCaseOrderByNameAscKeyAsc(
                ComponentType.REDIS, "redis", pageable))
                .thenReturn(result);

        assertThat(service.getEnabledTemplates(pageable, "  redis  ", ComponentType.REDIS)).isSameAs(result);
    }

    @Test
    void listsAllTemplatesInDeterministicTypeAndKeyOrder() {
        ComponentTemplate http = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        ComponentTemplate redis = new ComponentTemplate("redis", "Redis", ComponentType.REDIS, false,
                new ComponentConfiguration("DEFAULT", Map.of()));
        Sort expectedSort = Sort.by(Sort.Order.asc("type"), Sort.Order.asc("key"));
        when(repository.findAll(expectedSort)).thenReturn(List.of(http, redis));

        assertThat(service.getAllTemplates()).containsExactly(http, redis);
    }

    @Test
    void updatesTemplateNameAvailabilityOrBothWhileKeepingTypeAndDefaultsImmutable() {
        ComponentConfiguration initial = new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0));
        ComponentTemplate existing = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, initial);
        when(repository.findByKey("http-service")).thenReturn(Optional.of(existing));

        ComponentTemplate renamed = service.updateTemplate("http-service", "  Cafe\u0301 API  ", null);
        assertThat(renamed.getName()).isEqualTo("Caf\u00e9 API");
        assertThat(renamed.isEnabled()).isTrue();
        assertThat(renamed.getType()).isEqualTo(ComponentType.HTTP_SERVICE);
        assertThat(renamed.getInitialConfiguration()).isEqualTo(initial);

        ComponentTemplate disabled = service.updateTemplate("http-service", null, false);
        assertThat(disabled.getName()).isEqualTo("Caf\u00e9 API");
        assertThat(disabled.isEnabled()).isFalse();

        ComponentTemplate restored = service.updateTemplate("http-service", "HTTP Service", true);
        assertThat(restored.getName()).isEqualTo("HTTP Service");
        assertThat(restored.isEnabled()).isTrue();
    }

    @Test
    void validatesNameLengthInUnicodeCodePointsAndRejectsEmptyUpdates() {
        ComponentTemplate existing = new ComponentTemplate("redis", "Redis", ComponentType.REDIS, true,
                new ComponentConfiguration("DEFAULT", Map.of()));
        when(repository.findByKey("redis")).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> service.updateTemplate("redis", null, null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Nothing to update");
        assertThatThrownBy(() -> service.updateTemplate("redis", "   ", null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Template name is required");
        assertThatThrownBy(() -> service.updateTemplate("redis", "A".repeat(31), null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Template name must contain at most 30 characters");

        String thirtyEmoji = "\uD83D\uDE80".repeat(30);
        assertThat(service.updateTemplate("redis", thirtyEmoji, null).getName()).isEqualTo(thirtyEmoji);

        assertThatThrownBy(() -> service.updateTemplate("redis", "\uD83D\uDE80".repeat(31), null))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Template name must contain at most 30 characters");
    }

    @Test
    void rejectsUnknownTemplateKeyOnUpdate() {
        when(repository.findByKey("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.updateTemplate("missing", "Name", null))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("Component template not found");
    }
}
