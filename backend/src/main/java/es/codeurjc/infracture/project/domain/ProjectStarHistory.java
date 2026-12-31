package es.codeurjc.infracture.project.domain;

import java.time.LocalDate;
import java.util.List;

public record ProjectStarHistory(
        StarHistoryGrouping grouping,
        long recentStars,
        LocalDate firstStarDate,
        List<Point> points) {

    public record Point(
            LocalDate from,
            LocalDate to,
            long added,
            long total) {
    }
}
