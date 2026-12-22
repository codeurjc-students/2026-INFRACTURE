package es.codeurjc.infracture.activity.application;

import java.time.LocalDate;
import java.util.List;

// What an account did each day since a Monday about a year ago. Days with nothing are left out.
public record Activity(LocalDate from, LocalDate to, List<Day> days) {

    public record Day(LocalDate date, int projects, int scenarios, int runs) {
    }
}
