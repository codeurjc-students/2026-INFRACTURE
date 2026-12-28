package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.shared.InvalidDataException;
import java.util.Locale;

public enum StarredProjectSort {
    STARRED,
    STARS,
    NAME;

    public static StarredProjectSort fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return STARRED;
        }
        try {
            return StarredProjectSort.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid sort option: " + raw);
        }
    }
}
