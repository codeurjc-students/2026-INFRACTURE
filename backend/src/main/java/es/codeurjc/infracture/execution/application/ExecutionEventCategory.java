package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.ExecutionEvent.Kind;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.List;
import java.util.Locale;

// Separates lifecycle/state events (30-day retention) from container/load log lines (7-day retention).
public enum ExecutionEventCategory {
    EVENTS,
    LOGS;

    public List<Kind> kinds() {
        return switch (this) {
            case EVENTS -> List.of(Kind.EVENT, Kind.STATE);
            case LOGS -> List.of(Kind.LOG);
        };
    }

    public static ExecutionEventCategory fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return EVENTS;
        }
        try {
            return ExecutionEventCategory.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid event category: " + raw);
        }
    }
}
