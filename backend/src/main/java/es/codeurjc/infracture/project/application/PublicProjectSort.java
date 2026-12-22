package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;
import org.springframework.data.domain.Sort;

public enum PublicProjectSort {
    RECENT,
    NAME,
    LOAD;

    public Sort toSort() {
        return switch (this) {
            case RECENT -> Sort.by(Sort.Order.desc("publishedAt"), Sort.Order.desc("id"));
            case NAME -> Sort.by(Sort.Order.asc("name").ignoreCase(), Sort.Order.asc("id"));
            // PublicProjectSpecification sets this order, because the load is not a field of the project.
            case LOAD -> Sort.unsorted();
        };
    }

    public static PublicProjectSort fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return RECENT;
        }
        try {
            return PublicProjectSort.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid sort option: " + raw);
        }
    }
}
