package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.identity.application.AccountExecutionControl;
import es.codeurjc.infracture.identity.application.AccountExecutionState;
import java.time.Clock;
import java.util.Optional;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
public class ExecutionAccountControl implements AccountExecutionControl {

    private final ExecutionRepository executions;
    private final ExecutionJournal journal;
    private final ExecutionEventSignal signal;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    public ExecutionAccountControl(ExecutionRepository executions, ExecutionJournal journal,
            ExecutionEventSignal signal, ApplicationEventPublisher eventPublisher, Clock clock) {
        this.executions = executions;
        this.journal = journal;
        this.signal = signal;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<AccountExecutionState> stopActiveForAccount(Long userId) {
        wakeStreamsAfterCommit();
        Optional<Execution> active = executions.findForUpdateByReleasedAtIsNull();
        if (active.isEmpty()) {
            return Optional.empty();
        }
        Execution execution = active.get();
        if (!userId.equals(execution.getScenario().getProject().getOwner().getId())) {
            return Optional.empty();
        }
        ExecutionJournal.Mark before = ExecutionJournal.mark(execution);
        execution.stopForAccountDeactivation();
        journal.recordChanges(before, execution, clock.instant());
        eventPublisher.publishEvent(new ExecutionWorkEvent());
        return Optional.of(toState(execution));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<AccountExecutionState> activeExecution() {
        return executions.findByReleasedAtIsNull().map(ExecutionAccountControl::toState);
    }

    private void wakeStreamsAfterCommit() {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                signal.wakeEveryStream();
            }
        });
    }

    private static AccountExecutionState toState(Execution execution) {
        return new AccountExecutionState(
                execution.getScenario().getProject().getOwner().getId(),
                execution.getPhase().name(),
                execution.getStopCause() == null ? null : execution.getStopCause().name(),
                execution.getCleanupFailures(),
                execution.getCleanupError(),
                execution.isCleanupRetryNeeded());
    }
}
