package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;

public enum PublicProjectSort {
    RECENT,
    TRENDING,
    NAME,
    LOAD,
    STARS;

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
