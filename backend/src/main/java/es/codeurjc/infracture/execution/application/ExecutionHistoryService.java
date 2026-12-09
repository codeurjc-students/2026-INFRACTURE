package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.persistence.ExecutionEventRepository;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.time.Instant;
import java.util.List;
import org.springframework.data.domain.Limit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

// Owner-only execution history listing and bounded event/log pages.
@Service
public class ExecutionHistoryService {

    public static final int MAX_EVENTS_PER_PAGE = 200;
    private static final Instant EARLIEST = Instant.EPOCH;
    private static final Instant LATEST = Instant.parse("9999-12-31T23:59:59Z");

    private final ExecutionRepository executions;
    private final ExecutionEventRepository events;
    private final ExecutionService executionService;
    private final UserService users;
    private final EvidenceRetentionPolicy retention;

    public ExecutionHistoryService(ExecutionRepository executions, ExecutionEventRepository events,
            ExecutionService executionService, UserService users, EvidenceRetentionPolicy retention) {
        this.executions = executions;
        this.events = events;
        this.executionService = executionService;
        this.users = users;
        this.retention = retention;
    }

    public record EventPage(List<ExecutionEvent> items, boolean hasMore, long nextAfter,
            Instant expiredAt, long retentionDays) {
    }

    @Transactional(readOnly = true)
    public Page<Execution> listOwn(String ownerEmail, Long scenarioId, ExecutionResultFilter result,
            Instant from, Instant to, ExecutionHistorySort sort, Pageable pageable) {
        if (from != null && to != null && !from.isBefore(to)) {
            throw new InvalidDataException("from must be before to");
        }
        User owner = users.getUserByEmail(ownerEmail);
        ExecutionHistorySort effectiveSort = sort == null ? ExecutionHistorySort.RECENT : sort;
        Pageable sorted = PageRequest.of(pageable.getPageNumber(), pageable.getPageSize(), effectiveSort.toSort());
        return executions.searchOwnHistory(
                owner.getId(),
                scenarioId,
                result != null && result.activeOnly(),
                result != null ? result.outcome() : null,
                from != null ? from : EARLIEST,
                to != null ? to : LATEST,
                sorted);
    }

    @Transactional(readOnly = true)
    public EventPage readEvents(String ownerEmail, Long projectId, Long scenarioId, Long executionId,
            ExecutionEventCategory category, long after, int limit) {
        if (after < 0) {
            throw new InvalidDataException("after must not be negative");
        }
        if (limit < 1 || limit > MAX_EVENTS_PER_PAGE) {
            throw new InvalidDataException("limit must be between 1 and %d".formatted(MAX_EVENTS_PER_PAGE));
        }
        Execution execution = executionService.ownExecution(ownerEmail, projectId, scenarioId, executionId, false);
        ExecutionEventCategory effectiveCategory = category == null ? ExecutionEventCategory.EVENTS : category;

        List<ExecutionEvent> found = events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(
                execution.getId(), effectiveCategory.kinds(), after, Limit.of(limit + 1));
        boolean hasMore = found.size() > limit;
        List<ExecutionEvent> page = hasMore ? found.subList(0, limit) : found;
        long nextAfter = page.isEmpty() ? after : page.getLast().getId();
        Instant expiredAt = effectiveCategory == ExecutionEventCategory.LOGS
                ? execution.getLogsPurgedAt()
                : execution.getEventsPurgedAt();
        long retentionDays = effectiveCategory == ExecutionEventCategory.LOGS
                ? retention.logsDays()
                : retention.eventsDays();
        return new EventPage(List.copyOf(page), hasMore, nextAfter, expiredAt, retentionDays);
    }
}
