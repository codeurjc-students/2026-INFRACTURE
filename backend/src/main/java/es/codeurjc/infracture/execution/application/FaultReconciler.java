package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.persistence.ExecutionRepository;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

// Applies and reverts queued faults outside database transactions, then commits each observed outcome
// under the execution row lock so events stay ordered and recovery windows open atomically.
@Component
class FaultReconciler {

    record PendingWork(Long faultId, UUID componentKey, boolean revert) {
    }

    private final ExecutionRepository executions;
    private final FaultActionRepository faults;
    private final RuntimeEngine engine;
    private final ExecutionJournal journal;
    private final Duration recoveryWindow;
    private final Clock clock;
    private final TransactionTemplate transactions;

    FaultReconciler(ExecutionRepository executions, FaultActionRepository faults, RuntimeEngine engine,
            ExecutionJournal journal,
            @Value("${infracture.execution.recovery-window:60s}") Duration recoveryWindow,
            Clock clock, PlatformTransactionManager transactionManager) {
        this.executions = executions;
        this.faults = faults;
        this.engine = engine;
        this.journal = journal;
        this.recoveryWindow = recoveryWindow;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    boolean process(Execution execution, List<PendingWork> work, BooleanSupplier isStopping) {
        for (PendingWork item : work) {
            if (isStopping.getAsBoolean()) {
                return true;
            }
            boolean engineHealthy = item.revert()
                    ? revertFault(execution, item)
                    : applyFault(execution, item);
            if (!engineHealthy) {
                return false;
            }
        }
        return true;
    }

    private boolean applyFault(Execution execution, PendingWork item) {
        String failureReason = null;
        try {
            engine.stopComponent(execution.getPlan(), item.componentKey());
        } catch (RuntimeEngineException exception) {
            try {
                ComponentStatus actual = engine.componentStatus(execution.getPlan(), item.componentKey());
                if (actual != ComponentStatus.EXITED) {
                    failureReason = exception.getMessage();
                }
            } catch (RuntimeEngineException statusFailure) {
                commitEngineFailure(execution.getId(), item.faultId(), FaultStatus.PENDING,
                        exception.getMessage(), statusFailure.getMessage());
                return false;
            }
        }
        String finalFailure = failureReason;
        transactions.executeWithoutResult(status -> commitApply(execution.getId(), item.faultId(), finalFailure));
        return true;
    }

    private boolean revertFault(Execution execution, PendingWork item) {
        String failureReason = null;
        try {
            engine.startComponent(execution.getPlan(), item.componentKey());
        } catch (RuntimeEngineException exception) {
            try {
                ComponentStatus actual = engine.componentStatus(execution.getPlan(), item.componentKey());
                if (actual == null || actual == ComponentStatus.EXITED) {
                    failureReason = exception.getMessage();
                }
            } catch (RuntimeEngineException statusFailure) {
                commitEngineFailure(execution.getId(), item.faultId(), FaultStatus.REVERTING,
                        exception.getMessage(), statusFailure.getMessage());
                return false;
            }
        }
        String finalFailure = failureReason;
        transactions.executeWithoutResult(status -> commitRevert(execution.getId(), item.faultId(), finalFailure));
        return true;
    }

    private void commitApply(Long executionId, Long faultId, String failureReason) {
        Execution locked = executions.findForUpdateById(executionId).orElseThrow();
        FaultAction fault = faults.findByIdAndExecutionId(faultId, executionId).orElse(null);
        if (fault == null || fault.getStatus() != FaultStatus.PENDING) {
            return;
        }
        Instant now = clock.instant();
        if (failureReason == null) {
            fault.markActive(now);
            locked.clearRecoveryWindow();
        } else {
            fault.markFailed(failureReason, now);
        }
        faults.saveAndFlush(fault);
        journal.recordFault(executionId, fault, now);
    }

    private void commitRevert(Long executionId, Long faultId, String failureReason) {
        Execution locked = executions.findForUpdateById(executionId).orElseThrow();
        FaultAction fault = faults.findByIdAndExecutionId(faultId, executionId).orElse(null);
        if (fault == null || fault.getStatus() != FaultStatus.REVERTING) {
            return;
        }
        Instant now = clock.instant();
        if (failureReason == null) {
            fault.markEnded(now);
        } else {
            fault.markFailed(failureReason, now);
        }
        faults.saveAndFlush(fault);
        journal.recordFault(executionId, fault, now);
        // Open the recovery window whenever RUNNING (even if Stop already arrived) once no applied fault
        // remains, excluding PENDING faults so a later failed apply cannot erase recovery protection.
        if (locked.getPhase() == Phase.RUNNING
                && !faults.existsByExecutionIdAndStatusIn(executionId, FaultStatus.APPLIED)) {
            locked.openRecoveryWindow(now, recoveryWindow);
        }
    }

    private void commitEngineFailure(Long executionId, Long faultId, FaultStatus expectedStatus,
            String faultReason, String engineReason) {
        transactions.executeWithoutResult(status -> {
            Execution locked = executions.findForUpdateById(executionId).orElseThrow();
            ExecutionJournal.Mark before = ExecutionJournal.mark(locked);
            Instant now = clock.instant();
            FaultAction fault = faults.findByIdAndExecutionId(faultId, executionId).orElse(null);
            if (fault != null && fault.getStatus() == expectedStatus) {
                fault.markFailed(faultReason, now);
                faults.saveAndFlush(fault);
                journal.recordFault(executionId, fault, now);
            }
            locked.fail(engineReason);
            journal.recordChanges(before, locked, now);
        });
    }
}
