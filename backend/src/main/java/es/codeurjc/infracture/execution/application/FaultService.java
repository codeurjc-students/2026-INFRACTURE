package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultKind;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.FaultTargetKind;
import es.codeurjc.infracture.execution.domain.Phase;
import es.codeurjc.infracture.execution.persistence.FaultActionRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FaultService {

    private final ExecutionService executionService;
    private final FaultActionRepository faults;
    private final ExecutionJournal journal;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    public FaultService(ExecutionService executionService, FaultActionRepository faults, ExecutionJournal journal,
            ApplicationEventPublisher eventPublisher, Clock clock) {
        this.executionService = executionService;
        this.faults = faults;
        this.journal = journal;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    @Transactional
    public FaultAction requestFault(Long authorId, String ownerEmail, Long projectId, Long scenarioId,
            Long executionId, FaultKind kind, FaultTargetKind targetKind, String targetKey) {

        Execution execution = executionService.ownExecution(ownerEmail, projectId, scenarioId, executionId, true);
        if (execution.getPhase() != Phase.RUNNING || execution.getStopCause() != null) {
            throw new ConflictException("Faults can only be injected while the experiment is running.");
        }
        String canonicalTargetKey = resolveComponentKey(execution, targetKind, targetKey);
        if (faults.existsByExecutionIdAndTargetKindAndTargetKeyAndStatusIn(
                execution.getId(), targetKind, canonicalTargetKey, FaultStatus.OPEN)) {
            throw new ConflictException("An active fault already exists for this component.");
        }

        Instant now = clock.instant();
        FaultAction fault = faults.saveAndFlush(FaultAction.request(
                execution.getId(), targetKind, canonicalTargetKey, kind, authorId, now));
        journal.recordFault(execution.getId(), fault, now);
        eventPublisher.publishEvent(new ExecutionWorkEvent());
        return fault;
    }

    @Transactional
    public FaultAction endFault(String ownerEmail, Long projectId, Long scenarioId, Long executionId, Long faultId) {
        Execution execution = executionService.ownExecution(ownerEmail, projectId, scenarioId, executionId, true);
        FaultAction fault = faults.findByIdAndExecutionId(faultId, execution.getId())
                .orElseThrow(() -> new NotFoundException("Fault not found"));
        return switch (fault.getStatus()) {
            case PENDING -> throw new ConflictException("Wait until the fault finishes applying before ending it.");
            case ACTIVE -> {
                if (execution.getPhase() != Phase.RUNNING || execution.getStopCause() != null) {
                    throw new ConflictException("Faults can only be ended while the experiment is running.");
                }
                fault.requestEnd();
                faults.saveAndFlush(fault);
                journal.recordFault(execution.getId(), fault, clock.instant());
                eventPublisher.publishEvent(new ExecutionWorkEvent());
                yield fault;
            }
            case REVERTING, ENDED, FAILED -> fault;
        };
    }

    private static String resolveComponentKey(Execution execution, FaultTargetKind targetKind, String rawKey) {
        if (targetKind != FaultTargetKind.COMPONENT) {
            throw new InvalidDataException("Unsupported fault target kind: " + targetKind);
        }
        if (rawKey == null || rawKey.isBlank()) {
            throw new InvalidDataException("Target component key is required.");
        }
        UUID parsed;
        try {
            parsed = UUID.fromString(rawKey.strip());
        } catch (IllegalArgumentException exception) {
            throw new InvalidDataException("Invalid component key: " + rawKey);
        }
        for (ExecutedComponent component : execution.getComponents()) {
            if (component.getKey().equals(parsed)) {
                return component.getKey().toString();
            }
        }
        throw new InvalidDataException("Component %s does not belong to this execution.".formatted(parsed));
    }
}
