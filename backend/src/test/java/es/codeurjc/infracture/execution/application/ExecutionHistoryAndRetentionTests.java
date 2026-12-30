package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.api.ExecutionDTO;
import es.codeurjc.infracture.execution.api.ExecutionMapperImpl;
import es.codeurjc.infracture.execution.api.ExecutionSummaryDTO;
import es.codeurjc.infracture.execution.application.ExecutionHistoryService.EventPage;
import es.codeurjc.infracture.execution.application.ExecutionView.Node;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import es.codeurjc.infracture.execution.domain.ExecutionEvent.Kind;
import es.codeurjc.infracture.execution.domain.Outcome;
import es.codeurjc.infracture.execution.persistence.ExecutionEventRepository;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Limit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.test.util.ReflectionTestUtils;

class ExecutionHistoryAndRetentionTests {

    private static final String OWNER = "alice@example.com";
    private static final Instant T0 = Instant.parse("2026-11-21T10:00:00Z");

    private final ExecutionRepository executions = mock(ExecutionRepository.class);
    private final ExecutionEventRepository events = mock(ExecutionEventRepository.class);
    private final ExecutionService executionService = mock(ExecutionService.class);
    private final UserService users = mock(UserService.class);
    private final EvidenceRetentionPolicy policy = new EvidenceRetentionPolicy(
            Duration.ofDays(7), Duration.ofDays(30), Duration.ofDays(30));
    private final ExecutionHistoryService service = new ExecutionHistoryService(
            executions, events, executionService, users, policy);

    @Test
    void retentionPolicyRejectsZeroOrNegativeDurationsAndKeepsCategoriesDistinct() {
        EvidenceRetentionPolicy custom = new EvidenceRetentionPolicy(
                Duration.ofDays(5), Duration.ofDays(20), Duration.ofDays(45));
        assertThat(custom.logsDays()).isEqualTo(5);
        assertThat(custom.eventsDays()).isEqualTo(20);
        assertThat(custom.metricsDays()).isEqualTo(45);

        assertThatThrownBy(() -> new EvidenceRetentionPolicy(Duration.ZERO, Duration.ofDays(30), Duration.ofDays(30)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(
                () -> new EvidenceRetentionPolicy(Duration.ofDays(7), Duration.ofDays(-1), Duration.ofDays(30)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EvidenceRetentionPolicy(Duration.ofDays(7), Duration.ofDays(30), null))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> new EvidenceRetentionPolicy(Duration.ofHours(36), Duration.ofDays(30),
                Duration.ofDays(30)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void sortsAndFiltersValidateInputsAndPlaceNullDurationLast() {
        assertThat(ExecutionHistorySort.fromValue(null)).isEqualTo(ExecutionHistorySort.RECENT);
        assertThat(ExecutionHistorySort.fromValue(" ")).isEqualTo(ExecutionHistorySort.RECENT);
        assertThat(ExecutionHistorySort.fromValue("longest").toSort())
                .isEqualTo(Sort.by(Sort.Order.desc("durationSeconds").nullsLast(), Sort.Order.desc("id")));
        assertThat(ExecutionHistorySort.fromValue("shortest").toSort())
                .isEqualTo(Sort.by(Sort.Order.asc("durationSeconds").nullsLast(), Sort.Order.asc("id")));
        assertThat(ExecutionHistorySort.fromValue("oldest").toSort())
                .isEqualTo(Sort.by(Sort.Order.asc("createdAt"), Sort.Order.asc("id")));
        assertThatThrownBy(() -> ExecutionHistorySort.fromValue("bogus"))
                .isInstanceOf(InvalidDataException.class);

        assertThat(ExecutionResultFilter.fromValue(null)).isNull();
        assertThat(ExecutionResultFilter.fromValue("active").activeOnly()).isTrue();
        assertThat(ExecutionResultFilter.fromValue("active").outcome()).isNull();
        assertThat(ExecutionResultFilter.fromValue("failed").outcome()).isEqualTo(Outcome.FAILED);
        assertThatThrownBy(() -> ExecutionResultFilter.fromValue("unknown"))
                .isInstanceOf(InvalidDataException.class);

        assertThat(ExecutionEventCategory.fromValue(null)).isEqualTo(ExecutionEventCategory.EVENTS);
        assertThat(ExecutionEventCategory.fromValue("events").kinds()).containsExactly(Kind.EVENT, Kind.STATE);
        assertThat(ExecutionEventCategory.fromValue("logs").kinds()).containsExactly(Kind.LOG);
        assertThatThrownBy(() -> ExecutionEventCategory.fromValue("metrics"))
                .isInstanceOf(InvalidDataException.class);
    }

    @Test
    void listOwnRejectsInvalidDateRangeAndAppliesOwnerScoping() {
        assertThatThrownBy(() -> service.listOwn(OWNER, null, null, T0, T0, ExecutionHistorySort.RECENT,
                PageRequest.of(0, 10)))
                .isInstanceOf(InvalidDataException.class)
                .hasMessageContaining("from must be before to");
        assertThatThrownBy(() -> service.listOwn(OWNER, null, null, T0.plusSeconds(10), T0,
                ExecutionHistorySort.RECENT, PageRequest.of(0, 10)))
                .isInstanceOf(InvalidDataException.class);

        User owner = new User("alice", "hash", OWNER, "Alice", UserRole.USER);
        ReflectionTestUtils.setField(owner, "id", 42L);
        when(users.getUserByEmail(OWNER)).thenReturn(owner);
        when(executions.searchOwnHistory(eq(42L), eq(9L), eq(false), eq(Outcome.COMPLETED), eq(T0),
                eq(T0.plusSeconds(60)), any())).thenReturn(new PageImpl<>(List.of()));

        Page<Execution> result = service.listOwn(OWNER, 9L, ExecutionResultFilter.COMPLETED, T0, T0.plusSeconds(60),
                ExecutionHistorySort.LONGEST, PageRequest.of(0, 10));

        assertThat(result).isEmpty();
        verify(executions).searchOwnHistory(eq(42L), eq(9L), eq(false), eq(Outcome.COMPLETED), eq(T0),
                eq(T0.plusSeconds(60)), eq(PageRequest.of(0, 10, ExecutionHistorySort.LONGEST.toSort())));
    }

    @Test
    void readEventsValidatesBoundsAndMapsIndependentRetentionMetadata() {
        assertThatThrownBy(() -> service.readEvents(OWNER, 1L, 2L, 3L, ExecutionEventCategory.EVENTS, -1, 10))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.readEvents(OWNER, 1L, 2L, 3L, ExecutionEventCategory.EVENTS, 0, 0))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.readEvents(OWNER, 1L, 2L, 3L, ExecutionEventCategory.EVENTS, 0, 201))
                .isInstanceOf(InvalidDataException.class);

        Execution execution = sampleExecution();
        Instant logsPurged = T0.plus(Duration.ofDays(8));
        ReflectionTestUtils.setField(execution, "logsPurgedAt", logsPurged);
        when(executionService.ownExecution(OWNER, 5L, 3L, 12L, false)).thenReturn(execution);

        ExecutionEvent e1 = ExecutionEvent.event(12L, null, "PHASE", Map.of("phase", "STARTING"), T0);
        ExecutionEvent e2 = ExecutionEvent.event(12L, null, "PHASE", Map.of("phase", "RUNNING"), T0.plusSeconds(5));
        ReflectionTestUtils.setField(e1, "id", 10L);
        ReflectionTestUtils.setField(e2, "id", 11L);
        when(events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(12L, List.of(Kind.EVENT, Kind.STATE), 0L,
                Limit.of(2))).thenReturn(List.of(e1, e2));
        when(events.findByExecutionIdAndKindInAndIdGreaterThanOrderById(12L, List.of(Kind.LOG), 0L,
                Limit.of(11))).thenReturn(List.of());

        EventPage eventPage = service.readEvents(OWNER, 5L, 3L, 12L, ExecutionEventCategory.EVENTS, 0, 1);
        assertThat(eventPage.items()).containsExactly(e1);
        assertThat(eventPage.hasMore()).isTrue();
        assertThat(eventPage.nextAfter()).isEqualTo(10L);
        assertThat(eventPage.expiredAt()).isNull();
        assertThat(eventPage.retentionDays()).isEqualTo(30);

        EventPage logPage = service.readEvents(OWNER, 5L, 3L, 12L, ExecutionEventCategory.LOGS, 0, 10);
        assertThat(logPage.items()).isEmpty();
        assertThat(logPage.hasMore()).isFalse();
        assertThat(logPage.expiredAt()).isEqualTo(logsPurged);
        assertThat(logPage.retentionDays()).isEqualTo(7);
    }

    @Test
    void mapperProjectsFrozenDesignConnectionsDurationAndRetention() {
        Execution execution = sampleExecution();
        ReflectionTestUtils.setField(execution, "createdAt", T0);
        ReflectionTestUtils.setField(execution, "releasedAt", T0.plusSeconds(42));
        ReflectionTestUtils.setField(execution, "logsPurgedAt", T0.plus(Duration.ofDays(8)));

        ExecutionMapperImpl mapper = new ExecutionMapperImpl();
        UUID ordersKey = execution.getComponents().getFirst().getKey();
        ExecutionView view = new ExecutionView(execution,
                Map.of(ordersKey, new Node(ComponentStatus.HEALTHY, "ok")), null, null, List.of(), policy);

        ExecutionDTO dto = mapper.toDTO(view);
        assertThat(dto.projectId()).isEqualTo(5L);
        assertThat(dto.scenarioName()).isEqualTo("Original scenario");
        assertThat(dto.durationSeconds()).isEqualTo(42L);
        assertThat(dto.components()).hasSize(2);
        assertThat(dto.components().getFirst().contractVersion()).isEqualTo(1);
        assertThat(dto.components().getFirst().profile()).isEqualTo("DATABASE_CRUD");
        assertThat(dto.components().getFirst().parameters()).containsEntry("responseDelayMs", 25);
        assertThat(dto.connections()).hasSize(1);
        assertThat(dto.connections().getFirst().port()).isEqualTo("database");
        assertThat(dto.evidence().logs().retentionDays()).isEqualTo(7);
        assertThat(dto.evidence().logs().expiredAt()).isEqualTo(T0.plus(Duration.ofDays(8)));
        assertThat(dto.evidence().events().retentionDays()).isEqualTo(30);
        assertThat(dto.evidence().events().expiredAt()).isNull();

        // Renaming the mutable scenario must not alter the frozen execution summary or detail name.
        execution.getScenario().changeDetails("Renamed later", null);
        ExecutionSummaryDTO summary = mapper.toSummaryDTO(execution);
        assertThat(summary.scenarioName()).isEqualTo("Original scenario");
        assertThat(summary.projectName()).isEqualTo("Lab");
        assertThat(summary.durationSeconds()).isEqualTo(42L);

        // Legacy rows without scenarioName fall back cleanly to the current scenario name.
        ReflectionTestUtils.setField(execution, "scenarioName", null);
        assertThat(mapper.toSummaryDTO(execution).scenarioName()).isEqualTo("Renamed later");
    }

    private Execution sampleExecution() {
        User alice = new User("alice", "hash", OWNER, "Alice", UserRole.USER);
        Project project = new Project(alice, "Lab", null);
        ReflectionTestUtils.setField(project, "id", 5L);
        Scenario scenario = new Scenario(project, "Original scenario", null);
        ReflectionTestUtils.setField(scenario, "id", 3L);
        UUID orders = UUID.fromString("3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10");
        UUID db = UUID.fromString("7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a");
        ComponentTemplate http = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        ComponentTemplate pg = new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL,
                true, new ComponentConfiguration("DEFAULT", Map.of()));
        scenario.replaceGraph(1,
                List.of(
                        new ComponentDraft(orders, "http-service", "orders-api", 0, 0,
                                new ComponentConfiguration("DATABASE_CRUD", Map.of("responseDelayMs", 25))),
                        new ComponentDraft(db, "postgresql", "orders-db", 120, 0,
                                new ComponentConfiguration("DEFAULT", Map.of()))),
                List.of(new Connection(orders, "database", db)),
                null,
                Map.of("http-service", http, "postgresql", pg));
        Execution execution = new Execution(scenario,
                Map.of(ComponentType.HTTP_SERVICE, 1, ComponentType.POSTGRESQL, 1), null);
        ReflectionTestUtils.setField(execution, "id", 12L);
        return execution;
    }
}
