package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.domain.StopCause;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.application.AccountExecutionState;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

class ExecutionAccountControlTests {

    private static final Instant NOW = Instant.parse("2026-12-09T10:00:00Z");

    private final ExecutionRepository executions = mock(ExecutionRepository.class);
    private final InMemoryExecutionEvents events = new InMemoryExecutionEvents();
    private final ExecutionJournal journal = new ExecutionJournal(events.repository, executions,
            new LogRedactor(new ExecutionCredentials(), "", ""));
    private final ExecutionEventSignal signal = mock(ExecutionEventSignal.class);
    private final ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
    private final ExecutionAccountControl control = new ExecutionAccountControl(executions, journal, signal,
            eventPublisher, Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    void stopsOwnedExecutionWithoutDuplicatingStopEventsAndWakesStreamsAfterCommit() {
        Execution execution = executionOwnedBy(7L, 55L);
        when(executions.findForUpdateByReleasedAtIsNull()).thenReturn(Optional.of(execution));

        TransactionSynchronizationManager.initSynchronization();
        try {
            Optional<AccountExecutionState> first = control.stopActiveForAccount(7L);
            Optional<AccountExecutionState> second = control.stopActiveForAccount(7L);

            assertThat(first)
                    .contains(new AccountExecutionState(7L, "RESERVED", "ACCOUNT_DEACTIVATED", 0, null, false));
            assertThat(second)
                    .contains(new AccountExecutionState(7L, "RESERVED", "ACCOUNT_DEACTIVATED", 0, null, false));
            assertThat(execution.getStopCause()).isEqualTo(StopCause.ACCOUNT_DEACTIVATED);
            assertThat(events.of(55L)).singleElement()
                    .extracting(event -> event.getPayload())
                    .isEqualTo(Map.of("type", "STOP", "cause", "ACCOUNT_DEACTIVATED"));
            verify(signal, never()).wakeEveryStream();

            TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
            verify(signal, times(2)).wakeEveryStream();
            verify(eventPublisher, times(2)).publishEvent(new ExecutionWorkEvent());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void ignoresActiveExecutionOwnedByAnotherAccountWhileStillWakingStreams() {
        Execution other = executionOwnedBy(99L, 56L);
        when(executions.findForUpdateByReleasedAtIsNull()).thenReturn(Optional.of(other));

        TransactionSynchronizationManager.initSynchronization();
        try {
            Optional<AccountExecutionState> state = control.stopActiveForAccount(7L);

            assertThat(state).isEmpty();
            assertThat(other.getStopCause()).isNull();
            assertThat(events.of(56L)).isEmpty();

            TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
            verify(signal).wakeEveryStream();
            verify(eventPublisher, never()).publishEvent(new ExecutionWorkEvent());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void returnsEmptyWhenNoExecutionIsActive() {
        when(executions.findByReleasedAtIsNull()).thenReturn(Optional.empty());

        assertThat(control.activeExecution()).isEmpty();
    }

    @Test
    void projectsCurrentActiveExecutionState() {
        Execution execution = executionOwnedBy(7L, 57L);
        execution.stopForAccountDeactivation();
        execution.beginStopping();
        execution.recordCleanupFailure("docker down failed", NOW);
        when(executions.findByReleasedAtIsNull()).thenReturn(Optional.of(execution));

        assertThat(control.activeExecution()).contains(
                new AccountExecutionState(7L, Phase.STOPPING.name(), StopCause.ACCOUNT_DEACTIVATED.name(), 1,
                        "docker down failed", false));
    }

    private Execution executionOwnedBy(Long ownerId, Long executionId) {
        User owner = new User("user_" + ownerId, "hash", "user" + ownerId + "@example.com", "User", UserRole.USER);
        owner.setId(ownerId);
        Project project = new Project(owner, "Lab", null);
        Scenario scenario = new Scenario(project, "Run", null);
        Execution execution = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        ReflectionTestUtils.setField(execution, "id", executionId);
        return execution;
    }
}
