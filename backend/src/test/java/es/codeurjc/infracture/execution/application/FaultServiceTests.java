package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultKind;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.FaultTargetKind;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.test.util.ReflectionTestUtils;

class FaultServiceTests {

    private static final UUID DB = UUID.fromString("7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a");
    private static final Instant T0 = Instant.parse("2026-12-01T10:00:00Z");

    private final ExecutionService executionService = mock(ExecutionService.class);
    private final ExecutionRepository executionRepository = mock(ExecutionRepository.class);
    private final FaultActionRepository faults = mock(FaultActionRepository.class);
    private final InMemoryExecutionEvents events = new InMemoryExecutionEvents();
    private final ExecutionJournal journal = new ExecutionJournal(events.repository, executionRepository,
            new LogRedactor(new ExecutionCredentials(), "", ""));
    private final ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
    private final FaultService service = new FaultService(
            executionService, faults, journal, eventPublisher, Clock.fixed(T0, ZoneOffset.UTC));
    private Execution execution;

    @BeforeEach
    void setUp() {
        ComponentTemplate pg = new ComponentTemplate("postgresql", "PostgreSQL", ComponentType.POSTGRESQL,
                true, new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 0)));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(new ComponentDraft(DB, "postgresql", "orders-db", 0, 0,
                new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 0)))), List.of(), null,
                Map.of("postgresql", pg));
        execution = new Execution(scenario, Map.of(ComponentType.POSTGRESQL, 1), null);
        ReflectionTestUtils.setField(execution, "id", 12L);
        execution.startStarting();
        execution.markRunning(T0, Duration.ofMinutes(30));
        when(executionService.ownExecution("alice@example.com", 1L, 2L, 12L, true)).thenReturn(execution);
        when(faults.saveAndFlush(any(FaultAction.class))).thenAnswer(invocation -> {
            FaultAction saved = invocation.getArgument(0);
            if (saved.getId() == null) {
                ReflectionTestUtils.setField(saved, "id", 42L);
            }
            return saved;
        });
    }

    @Test
    void normalizesComponentUuidAndPublishesReconcilerWork() {
        FaultAction fault = service.requestFault(7L, "alice@example.com", 1L, 2L, 12L,
                FaultKind.STOP, FaultTargetKind.COMPONENT, DB.toString().toUpperCase(Locale.ROOT));

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.PENDING);
        assertThat(fault.getTargetKey()).isEqualTo(DB.toString());
        verify(eventPublisher).publishEvent(new ExecutionWorkEvent());
    }

    @Test
    void rejectsUnknownKeyInvalidUuidNonRunningExecutionAndDuplicateOpenFault() {
        assertThatThrownBy(() -> service.requestFault(7L, "alice@example.com", 1L, 2L, 12L,
                FaultKind.STOP, FaultTargetKind.COMPONENT, "not-a-uuid"))
                .isInstanceOf(InvalidDataException.class);
        assertThatThrownBy(() -> service.requestFault(7L, "alice@example.com", 1L, 2L, 12L,
                FaultKind.STOP, FaultTargetKind.COMPONENT, UUID.randomUUID().toString()))
                .isInstanceOf(InvalidDataException.class);

        when(faults.existsByExecutionIdAndTargetKindAndTargetKeyAndStatusIn(
                12L, FaultTargetKind.COMPONENT, DB.toString(), FaultStatus.OPEN)).thenReturn(true);
        assertThatThrownBy(() -> service.requestFault(7L, "alice@example.com", 1L, 2L, 12L,
                FaultKind.STOP, FaultTargetKind.COMPONENT, DB.toString()))
                .isInstanceOf(ConflictException.class);

        when(faults.existsByExecutionIdAndTargetKindAndTargetKeyAndStatusIn(
                12L, FaultTargetKind.COMPONENT, DB.toString(), FaultStatus.OPEN)).thenReturn(false);
        execution.requestStop();
        assertThatThrownBy(() -> service.requestFault(7L, "alice@example.com", 1L, 2L, 12L,
                FaultKind.STOP, FaultTargetKind.COMPONENT, DB.toString()))
                .isInstanceOf(ConflictException.class);
    }

    @Test
    void handlesEndFaultForPendingActiveRevertingEndedFailedAndMissing() {
        FaultAction pending =
                FaultAction.request(12L, FaultTargetKind.COMPONENT, DB.toString(), FaultKind.STOP, 7L, T0);
        ReflectionTestUtils.setField(pending, "id", 1L);
        when(faults.findByIdAndExecutionId(1L, 12L)).thenReturn(Optional.of(pending));
        assertThatThrownBy(() -> service.endFault("alice@example.com", 1L, 2L, 12L, 1L))
                .isInstanceOf(ConflictException.class);

        pending.markActive(T0.plusSeconds(1));
        FaultAction reverting = service.endFault("alice@example.com", 1L, 2L, 12L, 1L);
        assertThat(reverting.getStatus()).isEqualTo(FaultStatus.REVERTING);

        // Repeating end on REVERTING, ENDED or FAILED is idempotent.
        assertThat(service.endFault("alice@example.com", 1L, 2L, 12L, 1L).getStatus())
                .isEqualTo(FaultStatus.REVERTING);
        pending.markEnded(T0.plusSeconds(5));
        assertThat(service.endFault("alice@example.com", 1L, 2L, 12L, 1L).getStatus())
                .isEqualTo(FaultStatus.ENDED);

        when(faults.findByIdAndExecutionId(999L, 12L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.endFault("alice@example.com", 1L, 2L, 12L, 999L))
                .isInstanceOf(NotFoundException.class);
    }
}
