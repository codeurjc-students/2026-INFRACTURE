package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;
import org.springframework.data.domain.Sort;

public enum ExecutionHistorySort {
    RECENT,
    OLDEST,
    LONGEST,
    SHORTEST;

    public Sort toSort() {
        return switch (this) {
            case RECENT -> Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"));
            case OLDEST -> Sort.by(Sort.Order.asc("createdAt"), Sort.Order.asc("id"));
            case LONGEST -> Sort.by(Sort.Order.desc("durationSeconds").nullsLast(), Sort.Order.desc("id"));
            case SHORTEST -> Sort.by(Sort.Order.asc("durationSeconds").nullsLast(), Sort.Order.asc("id"));
        };
    }

    public static ExecutionHistorySort fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return RECENT;
        }
        try {
            return ExecutionHistorySort.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid sort option: " + raw);
        }
    }
}
