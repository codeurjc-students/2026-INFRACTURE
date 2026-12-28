package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.domain.AccountCodeState;
import es.codeurjc.infracture.identity.domain.AccountCodeStateId;
import es.codeurjc.infracture.identity.domain.AccountVerificationCode;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.AccountCodeStateRepository;
import es.codeurjc.infracture.identity.persistence.AccountVerificationCodeRepository;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class VerificationCodeService {

    public static final Duration CODE_TTL = Duration.ofMinutes(10);
    public static final int MAX_ATTEMPTS_PER_CODE = 3;
    public static final int MAX_CODES_PER_HOUR = 5;
    public static final Duration RATE_WINDOW = Duration.ofHours(1);
    public static final int MAX_ACCUMULATED_FAILURES = 10;
    public static final Duration LOCKOUT_DURATION = Duration.ofMinutes(15);

    static final String COOLDOWN_MESSAGE = "Please wait before requesting a new code.";
    static final String HOURLY_LIMIT_MESSAGE = "Too many codes requested. Try again later.";
    static final String LOCKOUT_MESSAGE = "Too many failed attempts. Try again later.";

    private static final int CODE_BOUND = 1_000_000;
    private static final Pattern SIX_DIGITS = Pattern.compile("\\d{6}");

    private final AccountVerificationCodeRepository codeRepository;
    private final AccountCodeStateRepository stateRepository;
    private final PasswordEncoder passwordEncoder;
    private final Clock clock;
    private final Duration resendCooldown;
    private final SecureRandom secureRandom = new SecureRandom();

    public VerificationCodeService(
            AccountVerificationCodeRepository codeRepository,
            AccountCodeStateRepository stateRepository,
            PasswordEncoder passwordEncoder,
            Clock clock,
            @Value("${infracture.verification.resend-cooldown:60s}") Duration resendCooldown) {
        this.codeRepository = codeRepository;
        this.stateRepository = stateRepository;
        this.passwordEncoder = passwordEncoder;
        this.clock = clock;
        this.resendCooldown = resendCooldown;
    }

    public record VerificationCodeStatus(
            boolean codePending,
            Instant resendAvailableAt,
            Instant lockedUntil,
            long resendAfterSeconds,
            long lockedForSeconds) {
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public String issueCode(Long userId, VerificationCodePurpose purpose, String targetEmail) {
        Instant now = clock.instant();
        String normalizedEmail = normalizeEmail(targetEmail);
        cleanStale(userId, now);

        Optional<AccountCodeState> existingState = stateRepository.findById(new AccountCodeStateId(userId, purpose));
        if (existingState.isPresent() && existingState.get().isLockedAt(now)) {
            throw new VerificationRateLimitException(LOCKOUT_MESSAGE, existingState.get().getLockedUntil(), now);
        }

        List<AccountVerificationCode> recent = codeRepository
                .findByUserIdAndPurposeAndCreatedAtAfterOrderByCreatedAtAsc(userId, purpose, now.minus(RATE_WINDOW));
        if (!recent.isEmpty()) {
            Instant cooldownUntil = recent.getLast().getCreatedAt().plus(resendCooldown);
            if (cooldownUntil.isAfter(now)) {
                throw new VerificationRateLimitException(COOLDOWN_MESSAGE, cooldownUntil, now);
            }
            if (recent.size() >= MAX_CODES_PER_HOUR) {
                Instant windowOpensAt = recent.getFirst().getCreatedAt().plus(RATE_WINDOW);
                throw new VerificationRateLimitException(HOURLY_LIMIT_MESSAGE, windowOpensAt, now);
            }
        }

        codeRepository.findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(userId, purpose)
                .ifPresent(active -> {
                    active.cancel(now);
                    codeRepository.saveAndFlush(active);
                });

        String rawCode = generateSixDigitCode();
        String hash = passwordEncoder.encode(hashInput(purpose, userId, normalizedEmail, rawCode));
        Instant expiresAt = now.plus(CODE_TTL);
        codeRepository
                .saveAndFlush(new AccountVerificationCode(userId, purpose, normalizedEmail, hash, now, expiresAt));
        return rawCode;
    }

    // Failed attempts, 3rd-attempt cancellation and 10th-attempt lockout must commit even when throwing.
    @Transactional(propagation = Propagation.MANDATORY, noRollbackFor = { InvalidVerificationCodeException.class,
            VerificationRateLimitException.class })
    public void verifyAndConsume(Long userId, VerificationCodePurpose purpose, String expectedTargetEmail,
            String rawCode) {
        Instant now = clock.instant();
        String normalizedEmail = normalizeEmail(expectedTargetEmail);
        cleanStale(userId, now);

        AccountCodeState state = stateRepository.findById(new AccountCodeStateId(userId, purpose))
                .orElseGet(() -> new AccountCodeState(userId, purpose));
        if (state.isLockedAt(now)) {
            throw new VerificationRateLimitException(LOCKOUT_MESSAGE, state.getLockedUntil(), now);
        }

        AccountVerificationCode active = codeRepository
                .findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(userId, purpose)
                .orElse(null);

        boolean valid = active != null
                && !active.isExpiredAt(now)
                && active.getTargetEmail().equals(normalizedEmail)
                && rawCode != null
                && SIX_DIGITS.matcher(rawCode).matches()
                && passwordEncoder.matches(hashInput(purpose, userId, normalizedEmail, rawCode), active.getCodeHash());

        if (valid) {
            active.consume(now);
            state.resetFailures();
            codeRepository.saveAndFlush(active);
            stateRepository.saveAndFlush(state);
            return;
        }

        if (active != null) {
            if (active.isExpiredAt(now)) {
                active.cancel(now);
            } else {
                active.recordFailure(now, MAX_ATTEMPTS_PER_CODE);
            }
            codeRepository.saveAndFlush(active);
        }

        boolean lockedNow = state.recordFailure(now, MAX_ACCUMULATED_FAILURES, LOCKOUT_DURATION);
        stateRepository.saveAndFlush(state);

        if (lockedNow) {
            throw new VerificationRateLimitException(LOCKOUT_MESSAGE, state.getLockedUntil(), now);
        }
        throw new InvalidVerificationCodeException();
    }

    public Optional<String> activeTargetEmail(Long userId, VerificationCodePurpose purpose) {
        Instant now = clock.instant();
        return codeRepository
                .findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(userId, purpose)
                .filter(code -> code.isActiveAt(now))
                .map(AccountVerificationCode::getTargetEmail);
    }

    public Optional<String> unclosedTargetEmail(Long userId, VerificationCodePurpose purpose) {
        return codeRepository
                .findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(userId, purpose)
                .map(AccountVerificationCode::getTargetEmail);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void cancelPending(Long userId, VerificationCodePurpose purpose) {
        Instant now = clock.instant();
        codeRepository.findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(userId, purpose)
                .ifPresent(active -> {
                    active.cancel(now);
                    codeRepository.saveAndFlush(active);
                });
        cleanStale(userId, now);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void cancelAllPending(Long userId) {
        Instant now = clock.instant();
        List<AccountVerificationCode> activeCodes = codeRepository
                .findAllByUserIdAndConsumedAtIsNullAndCancelledAtIsNull(userId);
        if (!activeCodes.isEmpty()) {
            for (AccountVerificationCode code : activeCodes) {
                code.cancel(now);
            }
            codeRepository.saveAllAndFlush(activeCodes);
        }
        cleanStale(userId, now);
    }

    @Transactional(readOnly = true)
    public VerificationCodeStatus getStatus(Long userId, VerificationCodePurpose purpose, String expectedTargetEmail) {
        Instant now = clock.instant();
        String normalizedEmail = normalizeEmail(expectedTargetEmail);

        Optional<AccountCodeState> state = stateRepository.findById(new AccountCodeStateId(userId, purpose));
        Instant lockedUntil = state.filter(s -> s.isLockedAt(now)).map(AccountCodeState::getLockedUntil).orElse(null);

        Optional<AccountVerificationCode> active = codeRepository
                .findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(userId, purpose);
        boolean codePending = active.isPresent()
                && active.get().isActiveAt(now)
                && active.get().getTargetEmail().equals(normalizedEmail);

        List<AccountVerificationCode> recent = codeRepository
                .findByUserIdAndPurposeAndCreatedAtAfterOrderByCreatedAtAsc(userId, purpose, now.minus(RATE_WINDOW));

        Instant resendAvailableAt = lockedUntil;
        if (!recent.isEmpty()) {
            Instant cooldownUntil = recent.getLast().getCreatedAt().plus(resendCooldown);
            if (cooldownUntil.isAfter(now)) {
                resendAvailableAt = later(resendAvailableAt, cooldownUntil);
            }
            if (recent.size() >= MAX_CODES_PER_HOUR) {
                Instant windowOpensAt = recent.getFirst().getCreatedAt().plus(RATE_WINDOW);
                if (windowOpensAt.isAfter(now)) {
                    resendAvailableAt = later(resendAvailableAt, windowOpensAt);
                }
            }
        }

        long resendAfterSeconds = VerificationRateLimitException.computeRemainingSeconds(resendAvailableAt, now);
        long lockedForSeconds = VerificationRateLimitException.computeRemainingSeconds(lockedUntil, now);
        return new VerificationCodeStatus(codePending, resendAvailableAt, lockedUntil, resendAfterSeconds,
                lockedForSeconds);
    }

    private void cleanStale(Long userId, Instant now) {
        codeRepository.deleteStaleForUser(userId, now.minus(RATE_WINDOW), now);
    }

    private String generateSixDigitCode() {
        return String.format(Locale.ROOT, "%06d", secureRandom.nextInt(CODE_BOUND));
    }

    static String hashInput(VerificationCodePurpose purpose, Long userId, String normalizedEmail, String rawCode) {
        return purpose.name() + "\n" + userId + "\n" + normalizedEmail + "\n" + rawCode;
    }

    private static String normalizeEmail(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    private static Instant later(Instant first, Instant second) {
        if (first == null) {
            return second;
        }
        return second.isAfter(first) ? second : first;
    }
}
