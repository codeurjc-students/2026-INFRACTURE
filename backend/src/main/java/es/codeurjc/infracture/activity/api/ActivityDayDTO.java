package es.codeurjc.infracture.activity.api;

import java.time.LocalDate;

public record ActivityDayDTO(
        LocalDate date,
        int projects,
        int scenarios,
        int runs) {
}
