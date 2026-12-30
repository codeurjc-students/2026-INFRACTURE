package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectStarHistory;
import es.codeurjc.infracture.project.domain.ProjectStarHistory.Point;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.PublicProject;
import es.codeurjc.infracture.project.domain.StarHistoryGrouping;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ProjectRepository.ProjectStarCountRow;
import es.codeurjc.infracture.project.persistence.ProjectRepository.ProjectStarDayRow;
import es.codeurjc.infracture.project.persistence.ProjectRepository.PublicProjectRow;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProjectStarService {

    public static final Duration TRENDING_WINDOW = Duration.ofDays(30);
    private static final long MAX_DAILY_SPAN_DAYS = 90L;
    private static final long MAX_WEEKLY_SPAN_DAYS = 540L;

    public record ProjectStarCounts(long starCount, long recentStarCount) {
        public static final ProjectStarCounts ZERO = new ProjectStarCounts(0L, 0L);
    }

    private final ProjectRepository projectRepository;
    private final UserService userService;
    private final Clock clock;

    public ProjectStarService(ProjectRepository projectRepository, UserService userService, Clock clock) {
        this.projectRepository = projectRepository;
        this.userService = userService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ProjectStarState getStar(Long userId, Long projectId) {
        Project project = projectRepository.findPublicProjectById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        boolean starred = !project.getOwner().getId().equals(userId)
                && projectRepository.hasStar(userId, projectId);
        return new ProjectStarState(projectRepository.countActiveStars(projectId), starred);
    }

    // Locks users(actor) -> projects(target, FOR SHARE) to follow the global lock order and prevent inserting
    // a star on a project being unpublished or deleted concurrently.
    @Transactional
    public ProjectStarState star(Long userId, Long projectId) {
        userService.requireActiveLockedUser(userId);
        Project project = projectRepository.findWithShareLockById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        if (project.getVisibility() != ProjectVisibility.PUBLIC || !project.getOwner().isActive()) {
            throw new NotFoundException("Project not found");
        }
        if (project.getOwner().getId().equals(userId)) {
            throw new ConflictException("You cannot star your own project");
        }
        projectRepository.insertStarIfAbsent(userId, projectId, clock.instant());
        return new ProjectStarState(projectRepository.countActiveStars(projectId), true);
    }

    @Transactional
    public ProjectStarState unstar(Long userId, Long projectId) {
        projectRepository.findPublicProjectById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        projectRepository.deleteStar(userId, projectId);
        return new ProjectStarState(projectRepository.countActiveStars(projectId), false);
    }

    @Transactional(readOnly = true)
    public Page<PublicProject> getStarredProjects(Long userId, String query, StarredProjectSort sort,
            Pageable pageable) {
        StarredProjectSort effectiveSort = sort == null ? StarredProjectSort.STARRED : sort;
        String pattern = ProjectService.toContainsLikePattern(query);
        Page<PublicProjectRow> found = projectRepository.searchStarredProjects(userId, pattern, "",
                effectiveSort.name(), pageable);
        List<Long> ids = found.map(PublicProjectRow::getProjectId).getContent();
        Map<Long, Project> projects = ids.isEmpty()
                ? Map.of()
                : projectRepository.findPublicProjectsByIds(ids).stream()
                        .collect(Collectors.toMap(Project::getId, Function.identity()));
        List<PublicProject> content = found.stream()
                .filter(row -> projects.containsKey(row.getProjectId()))
                .map(row -> new PublicProject(projects.get(row.getProjectId()), row.getScenarioId(),
                        row.getScenarioName()))
                .toList();
        return new PageImpl<>(content, pageable, found.getTotalElements());
    }

    // Private projects hide their stars until republished.
    @Transactional(readOnly = true)
    public long starCount(Project project) {
        if (project == null || project.getId() == null || project.getVisibility() != ProjectVisibility.PUBLIC) {
            return 0L;
        }
        return projectRepository.countActiveStars(project.getId());
    }

    @Transactional(readOnly = true)
    public Map<Long, Long> starCounts(Collection<Project> projects) {
        return starTotals(projects).entrySet().stream()
                .collect(Collectors.toMap(Map.Entry::getKey, entry -> entry.getValue().starCount()));
    }

    @Transactional(readOnly = true)
    public Map<Long, ProjectStarCounts> starTotals(Collection<Project> projects) {
        List<Long> publicIds = projects.stream()
                .filter(Objects::nonNull)
                .filter(project -> project.getId() != null && project.getVisibility() == ProjectVisibility.PUBLIC)
                .map(Project::getId)
                .distinct()
                .toList();
        if (publicIds.isEmpty()) {
            return Map.of();
        }
        Instant recentSince = clock.instant().minus(TRENDING_WINDOW);
        return projectRepository.countActiveStarsByProjectIds(publicIds, recentSince).stream()
                .collect(Collectors.toMap(ProjectStarCountRow::getProjectId,
                        row -> new ProjectStarCounts(row.getStarCount(), row.getRecentStarCount())));
    }

    @Transactional(readOnly = true)
    public ProjectStarHistory getPublicStarHistory(Long projectId) {
        projectRepository.findPublicProjectById(projectId)
                .orElseThrow(() -> new NotFoundException("Project not found"));
        Instant now = clock.instant();
        Instant recentSince = now.minus(TRENDING_WINDOW);
        LocalDate today = LocalDate.ofInstant(now, ZoneOffset.UTC);
        List<ProjectStarDayRow> rows = projectRepository.countActiveStarsByUtcDay(projectId, recentSince);
        return buildHistory(rows, today);
    }

    private static ProjectStarHistory buildHistory(List<ProjectStarDayRow> rows, LocalDate today) {
        if (rows.isEmpty()) {
            return new ProjectStarHistory(StarHistoryGrouping.DAY, 0L, null, List.of());
        }
        LocalDate firstStarDate = rows.getFirst().getStarDate();
        LocalDate lastStarDate = rows.getLast().getStarDate();
        LocalDate endDate = lastStarDate.isAfter(today) ? lastStarDate : today;
        long spanDays = ChronoUnit.DAYS.between(firstStarDate, endDate);
        StarHistoryGrouping grouping = groupingForSpan(spanDays);

        long recentStars = 0L;
        Map<LocalDate, Long> addedByBucket = new HashMap<>();
        for (ProjectStarDayRow row : rows) {
            recentStars += row.getRecentStarCount();
            LocalDate bucket = bucketStart(row.getStarDate(), grouping);
            addedByBucket.merge(bucket, row.getStarCount(), Long::sum);
        }

        LocalDate anchor = firstStarDate.minusDays(1);
        List<Point> points = new ArrayList<>();
        points.add(new Point(anchor, anchor, 0L, 0L));

        long runningTotal = 0L;
        for (LocalDate start = bucketStart(firstStarDate, grouping); !start.isAfter(endDate); start = nextBucket(start,
                grouping)) {
            LocalDate bucketEnd = nextBucket(start, grouping).minusDays(1);
            LocalDate to = bucketEnd.isBefore(endDate) ? bucketEnd : endDate;
            long added = addedByBucket.getOrDefault(start, 0L);
            runningTotal += added;
            points.add(new Point(start, to, added, runningTotal));
        }
        return new ProjectStarHistory(grouping, recentStars, firstStarDate, List.copyOf(points));
    }

    private static StarHistoryGrouping groupingForSpan(long spanDays) {
        if (spanDays <= MAX_DAILY_SPAN_DAYS) {
            return StarHistoryGrouping.DAY;
        }
        if (spanDays <= MAX_WEEKLY_SPAN_DAYS) {
            return StarHistoryGrouping.WEEK;
        }
        return StarHistoryGrouping.MONTH;
    }

    private static LocalDate bucketStart(LocalDate date, StarHistoryGrouping grouping) {
        return switch (grouping) {
            case DAY -> date;
            case WEEK -> date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
            case MONTH -> date.withDayOfMonth(1);
        };
    }

    private static LocalDate nextBucket(LocalDate bucketStart, StarHistoryGrouping grouping) {
        return switch (grouping) {
            case DAY -> bucketStart.plusDays(1);
            case WEEK -> bucketStart.plusWeeks(1);
            case MONTH -> bucketStart.plusMonths(1);
        };
    }
}
