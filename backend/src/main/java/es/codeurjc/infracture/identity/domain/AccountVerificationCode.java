package es.codeurjc.infracture.identity.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "account_verification_codes")
public class AccountVerificationCode {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private Long userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "purpose", nullable = false, updatable = false, length = 32)
    private VerificationCodePurpose purpose;

    @Column(name = "target_email", nullable = false, updatable = false, length = 254)
    private String targetEmail;

    @Column(name = "code_hash", nullable = false, updatable = false, length = 255)
    private String codeHash;

    @Column(name = "attempts", nullable = false)
    private int attempts;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "expires_at", nullable = false, updatable = false)
    private Instant expiresAt;

    @Column(name = "consumed_at")
    private Instant consumedAt;

    @Column(name = "cancelled_at")
    private Instant cancelledAt;

    protected AccountVerificationCode() {
    }

    public AccountVerificationCode(Long userId, VerificationCodePurpose purpose, String targetEmail,
            String codeHash, Instant createdAt, Instant expiresAt) {
        this.userId = userId;
        this.purpose = purpose;
        this.targetEmail = targetEmail;
        this.codeHash = codeHash;
        this.attempts = 0;
        this.createdAt = createdAt;
        this.expiresAt = expiresAt;
    }

    public boolean isExpiredAt(Instant now) {
        return !expiresAt.isAfter(now);
    }

    public boolean isActiveAt(Instant now) {
        return consumedAt == null && cancelledAt == null && !isExpiredAt(now);
    }

    public void recordFailure(Instant now, int maxAttempts) {
        attempts++;
        if (attempts >= maxAttempts) {
            cancelledAt = now;
        }
    }

    public void consume(Instant now) {
        consumedAt = now;
    }

    public void cancel(Instant now) {
        if (consumedAt == null && cancelledAt == null) {
            cancelledAt = now;
        }
    }

    public Long getId() {
        return id;
    }

    public Long getUserId() {
        return userId;
    }

    public VerificationCodePurpose getPurpose() {
        return purpose;
    }

    public String getTargetEmail() {
        return targetEmail;
    }

    public String getCodeHash() {
        return codeHash;
    }

    public int getAttempts() {
        return attempts;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public Instant getConsumedAt() {
        return consumedAt;
    }

    public Instant getCancelledAt() {
        return cancelledAt;
    }

    @Override
    public String toString() {
        return "AccountVerificationCode[id=" + id + ", userId=" + userId + ", purpose=" + purpose
                + ", attempts=" + attempts + ", createdAt=" + createdAt + ", expiresAt=" + expiresAt + "]";
    }
}
