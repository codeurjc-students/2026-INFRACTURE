package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;
import org.springframework.data.domain.Sort;

public enum AdminUserSort {
    RECENT,
    NAME,
    USERNAME;

    public Sort toSort() {
        return switch (this) {
            case RECENT -> Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"));
            case NAME -> Sort.by(Sort.Order.asc("displayName").ignoreCase(), Sort.Order.asc("id"));
            case USERNAME -> Sort.by(Sort.Order.asc("username").ignoreCase(), Sort.Order.asc("id"));
        };
    }

    public static AdminUserSort fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return RECENT;
        }
        try {
            return AdminUserSort.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid sort option: " + raw);
        }
    }
}
