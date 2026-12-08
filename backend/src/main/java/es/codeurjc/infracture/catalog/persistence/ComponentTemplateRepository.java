package es.codeurjc.infracture.catalog.persistence;

import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ComponentTemplateRepository
        extends JpaRepository<ComponentTemplate, Long> {
    Page<ComponentTemplate> findAllByEnabledTrueAndNameContainingIgnoreCaseOrderByNameAscKeyAsc(
            String q,
            Pageable pageable);

    Page<ComponentTemplate> findAllByEnabledTrueAndTypeAndNameContainingIgnoreCaseOrderByNameAscKeyAsc(
            ComponentType type,
            String q,
            Pageable pageable);

    List<ComponentTemplate> findAllByKeyIn(Collection<String> keys);

    Optional<ComponentTemplate> findByKey(String key);
}
