package es.codeurjc.infracture.catalog.application;

import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.persistence.ComponentTemplateRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.text.Normalizer;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ComponentTemplateService {

    static final int MAX_NAME_LENGTH = 30;
    private static final Sort ADMIN_ORDER = Sort.by(Sort.Order.asc("type"), Sort.Order.asc("key"));

    private final ComponentTemplateRepository repository;

    public ComponentTemplateService(ComponentTemplateRepository repository) {
        this.repository = repository;
    }

    public Page<ComponentTemplate> getEnabledTemplates(
            Pageable pageable,
            String q,
            ComponentType type) {
        String search = q.trim();

        if (type == null) {
            return repository.findAllByEnabledTrueAndNameContainingIgnoreCaseOrderByNameAscKeyAsc(
                    search,
                    pageable);
        }

        return repository.findAllByEnabledTrueAndTypeAndNameContainingIgnoreCaseOrderByNameAscKeyAsc(
                type,
                search,
                pageable);
    }

    public Map<String, ComponentTemplate> getTemplatesByKey(Collection<String> keys) {
        return repository.findAllByKeyIn(keys).stream()
                .collect(Collectors.toMap(ComponentTemplate::getKey, Function.identity()));
    }

    @Transactional(readOnly = true)
    public List<ComponentTemplate> getAllTemplates() {
        return repository.findAll(ADMIN_ORDER);
    }

    @Transactional
    public ComponentTemplate updateTemplate(String key, String name, Boolean enabled) {
        if (name == null && enabled == null) {
            throw new InvalidDataException("Nothing to update");
        }
        ComponentTemplate template = repository.findByKey(key)
                .orElseThrow(() -> new NotFoundException("Component template not found"));
        if (name != null) {
            template.rename(normalizeAndValidateName(name));
        }
        if (enabled != null) {
            template.setEnabled(enabled);
        }
        return template;
    }

    private String normalizeAndValidateName(String raw) {
        String normalized = Normalizer.normalize(raw.strip(), Normalizer.Form.NFC);
        if (normalized.isEmpty()) {
            throw new InvalidDataException("Template name is required");
        }
        if (normalized.codePointCount(0, normalized.length()) > MAX_NAME_LENGTH) {
            throw new InvalidDataException(
                    "Template name must contain at most %d characters".formatted(MAX_NAME_LENGTH));
        }
        return normalized;
    }
}
