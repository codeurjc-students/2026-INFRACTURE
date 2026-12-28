package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.project.application.ScenarioExecutionControl;
import java.time.Clock;
import java.util.Collection;
import java.util.Optional;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Component
class ExecutionScenarioControl implements ScenarioExecutionControl {

    private final ExecutionRepository executions;
    private final ExecutionJournal journal;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    ExecutionScenarioControl(ExecutionRepository executions, ExecutionJournal journal,
            ApplicationEventPublisher eventPublisher, Clock clock) {
        this.executions = executions;
        this.journal = journal;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    @Override
    public boolean isReserved(Long scenarioId) {
        return executions.existsByScenarioIdAndReleasedAtIsNull(scenarioId);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void requestStop(Collection<Long> scenarioIds) {
        executions.findForUpdateByReleasedAtIsNull()
                .filter(execution -> scenarioIds.contains(execution.getScenario().getId()))
                .ifPresent(execution -> {
                    ExecutionJournal.Mark before = ExecutionJournal.mark(execution);
                    execution.requestStop();
                    journal.recordChanges(before, execution, clock.instant());
                    eventPublisher.publishEvent(new ExecutionWorkEvent());
                });
    }

    @Override
    public Optional<String> blockedCleanup(Long scenarioId) {
        return executions.findByScenarioIdAndReleasedAtIsNull(scenarioId)
                .filter(Execution::isCleanupRetryNeeded)
                .map(Execution::getCleanupError);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteHistory(Long scenarioId) {
        executions.deleteReleasedByScenarioId(scenarioId);
    }
}
