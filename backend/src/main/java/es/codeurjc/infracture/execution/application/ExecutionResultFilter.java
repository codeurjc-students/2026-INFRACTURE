package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.Outcome;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;

public enum ExecutionResultFilter {
    COMPLETED,
    FAILED,
    INTERRUPTED,
    ACTIVE;

    public Outcome outcome() {
        return switch (this) {
            case COMPLETED -> Outcome.COMPLETED;
            case FAILED -> Outcome.FAILED;
            case INTERRUPTED -> Outcome.INTERRUPTED;
            case ACTIVE -> null;
        };
    }

    public boolean activeOnly() {
        return this == ACTIVE;
    }

    public static ExecutionResultFilter fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return ExecutionResultFilter.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid result filter: " + raw);
        }
    }
}
