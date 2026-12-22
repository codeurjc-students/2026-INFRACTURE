package es.codeurjc.infracture.activity.api;

import java.time.LocalDate;
import java.util.List;

public record ActivityDTO(
        LocalDate from,
        LocalDate to,
        List<ActivityDayDTO> days) {
}
