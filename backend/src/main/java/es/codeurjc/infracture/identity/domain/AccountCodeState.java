package es.codeurjc.infracture.identity.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.time.Duration;
import java.time.Instant;

@Entity
@Table(name = "account_code_states")
@IdClass(AccountCodeStateId.class)
public class AccountCodeState {

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private Long userId;

    @Id
    @Enumerated(EnumType.STRING)
    @Column(name = "purpose", nullable = false, updatable = false, length = 32)
    private VerificationCodePurpose purpose;

    @Column(name = "accumulated_failures", nullable = false)
    private int accumulatedFailures;

    @Column(name = "locked_until")
    private Instant lockedUntil;

    protected AccountCodeState() {
    }

    public AccountCodeState(Long userId, VerificationCodePurpose purpose) {
        this.userId = userId;
        this.purpose = purpose;
        this.accumulatedFailures = 0;
    }

    public boolean isLockedAt(Instant now) {
        return lockedUntil != null && lockedUntil.isAfter(now);
    }

    public boolean recordFailure(Instant now, int maxAccumulatedFailures, Duration lockoutDuration) {
        accumulatedFailures++;
        if (accumulatedFailures >= maxAccumulatedFailures) {
            accumulatedFailures = 0;
            lockedUntil = now.plus(lockoutDuration);
            return true;
        }
        return false;
    }

    public void resetFailures() {
        accumulatedFailures = 0;
        lockedUntil = null;
    }

    public Long getUserId() {
        return userId;
    }

    public VerificationCodePurpose getPurpose() {
        return purpose;
    }

    public int getAccumulatedFailures() {
        return accumulatedFailures;
    }

    public Instant getLockedUntil() {
        return lockedUntil;
    }
}
