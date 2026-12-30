package es.codeurjc.infracture.execution.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;

// Record of a controlled request to alter an executed component and its observed outcome.
// Stored with a plain executionId (like ExecutionEvent) so execution row-locking queries stay lean.
@Entity
@Table(name = "fault_actions")
public class FaultAction {

    private static final int MAX_REASON_LENGTH = 1000;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "execution_id", nullable = false, updatable = false)
    private Long executionId;

    @Enumerated(EnumType.STRING)
    @Column(name = "target_kind", nullable = false, updatable = false)
    private FaultTargetKind targetKind;

    @Column(name = "target_key", nullable = false, updatable = false)
    private String targetKey;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, updatable = false)
    private FaultKind kind;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private FaultStatus status;

    @Column(name = "author_id", nullable = false, updatable = false)
    private Long authorId;

    @Column(name = "requested_at", nullable = false, updatable = false)
    private Instant requestedAt;

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "ended_at")
    private Instant endedAt;

    @Column(name = "failure_reason")
    private String failureReason;

    protected FaultAction() {
    }

    private FaultAction(Long executionId, FaultTargetKind targetKind, String targetKey, FaultKind kind,
            Long authorId, Instant requestedAt) {
        this.executionId = Objects.requireNonNull(executionId, "executionId must not be null");
        this.targetKind = Objects.requireNonNull(targetKind, "targetKind must not be null");
        this.targetKey = Objects.requireNonNull(targetKey, "targetKey must not be null");
        this.kind = Objects.requireNonNull(kind, "kind must not be null");
        this.authorId = Objects.requireNonNull(authorId, "authorId must not be null");
        this.requestedAt = Objects.requireNonNull(requestedAt, "requestedAt must not be null");
        this.status = FaultStatus.PENDING;
    }

    public static FaultAction request(Long executionId, FaultTargetKind targetKind, String targetKey, FaultKind kind,
            Long authorId, Instant now) {
        return new FaultAction(executionId, targetKind, targetKey, kind, authorId, now);
    }

    public void markActive(Instant now) {
        require(FaultStatus.PENDING);
        this.status = FaultStatus.ACTIVE;
        this.startedAt = Objects.requireNonNull(now, "now must not be null");
    }

    public void requestEnd() {
        require(FaultStatus.ACTIVE);
        this.status = FaultStatus.REVERTING;
    }

    public void markEnded(Instant now) {
        if (!status.isOpen()) {
            throw new IllegalStateException("Fault %d cannot end from status %s".formatted(id, status));
        }
        this.status = FaultStatus.ENDED;
        this.endedAt = Objects.requireNonNull(now, "now must not be null");
    }

    public void markFailed(String reason, Instant now) {
        if (status != FaultStatus.PENDING && status != FaultStatus.REVERTING) {
            throw new IllegalStateException("Fault %d cannot fail from status %s".formatted(id, status));
        }
        String text = reason == null || reason.isBlank() ? "Docker failed while applying the fault" : reason.strip();
        this.status = FaultStatus.FAILED;
        this.failureReason = text.length() > MAX_REASON_LENGTH ? text.substring(0, MAX_REASON_LENGTH) : text;
        this.endedAt = Objects.requireNonNull(now, "now must not be null");
    }

    private void require(FaultStatus expected) {
        if (status != expected) {
            throw new IllegalStateException(
                    "Fault %d must be %s, but it is %s".formatted(id, expected, status));
        }
    }

    public Long getId() {
        return id;
    }

    public Long getExecutionId() {
        return executionId;
    }

    public FaultTargetKind getTargetKind() {
        return targetKind;
    }

    public String getTargetKey() {
        return targetKey;
    }

    public FaultKind getKind() {
        return kind;
    }

    public FaultStatus getStatus() {
        return status;
    }

    public Long getAuthorId() {
        return authorId;
    }

    public Instant getRequestedAt() {
        return requestedAt;
    }

    public Instant getStartedAt() {
        return startedAt;
    }

    public Instant getEndedAt() {
        return endedAt;
    }

    public String getFailureReason() {
        return failureReason;
    }
}
