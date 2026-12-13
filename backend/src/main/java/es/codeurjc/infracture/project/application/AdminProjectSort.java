package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;
import org.springframework.data.domain.Sort;

public enum AdminProjectSort {
    RECENT,
    NAME;

    public Sort toSort() {
        return switch (this) {
            case RECENT -> Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"));
            case NAME -> Sort.by(Sort.Order.asc("name").ignoreCase(), Sort.Order.asc("id"));
        };
    }

    public static AdminProjectSort fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return RECENT;
        }
        try {
            return AdminProjectSort.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid sort option: " + raw);
        }
    }
}
