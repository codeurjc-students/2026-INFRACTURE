package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.domain.StarHistoryGrouping;
import java.time.LocalDate;
import java.util.List;

public record StarHistoryDTO(
        StarHistoryGrouping grouping,
        long recentStars,
        LocalDate firstStarDate,
        List<PointDTO> points) {

    public record PointDTO(
            LocalDate from,
            LocalDate to,
            long added,
            long total) {
    }
}
