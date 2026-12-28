package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.VerificationCodeService.VerificationCodeStatus;
import es.codeurjc.infracture.identity.domain.AccountCodeState;
import es.codeurjc.infracture.identity.domain.AccountCodeStateId;
import es.codeurjc.infracture.identity.domain.AccountVerificationCode;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.AccountCodeStateRepository;
import es.codeurjc.infracture.identity.persistence.AccountVerificationCodeRepository;
import es.codeurjc.infracture.security.MutableClock;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;

class VerificationCodeServiceTests {

    private static final Instant START = Instant.parse("2026-12-27T12:00:00Z");

    private final AccountVerificationCodeRepository codeRepository = mock(AccountVerificationCodeRepository.class);
    private final AccountCodeStateRepository stateRepository = mock(AccountCodeStateRepository.class);
    private final MutableClock clock = new MutableClock(START);
    private final List<AccountVerificationCode> storedCodes = new ArrayList<>();
    private final Map<AccountCodeStateId, AccountCodeState> storedStates = new HashMap<>();

    // Deterministic fast one-way encoder for unit tests (real Argon2id is verified in persistence integration tests).
    private final PasswordEncoder encoder = new PasswordEncoder() {
        @Override
        public String encode(CharSequence rawPassword) {
            try {
                byte[] digest = MessageDigest.getInstance("SHA-256")
                        .digest(rawPassword.toString().getBytes(StandardCharsets.UTF_8));
                return "sha256$" + HexFormat.of().formatHex(digest);
            } catch (NoSuchAlgorithmException exception) {
                throw new IllegalStateException(exception);
            }
        }

        @Override
        public boolean matches(CharSequence rawPassword, String encodedPassword) {
            return encode(rawPassword).equals(encodedPassword);
        }
    };

    private VerificationCodeService service;

    @BeforeEach
    void setUp() {
        when(codeRepository.saveAndFlush(any(AccountVerificationCode.class))).thenAnswer(inv -> {
            AccountVerificationCode code = inv.getArgument(0);
            if (!storedCodes.contains(code)) {
                storedCodes.add(code);
            }
            return code;
        });
        when(codeRepository.saveAllAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
        when(codeRepository.findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(any(), any()))
                .thenAnswer(inv -> {
                    Long userId = inv.getArgument(0);
                    VerificationCodePurpose purpose = inv.getArgument(1);
                    return storedCodes.stream()
                            .filter(c -> c.getUserId().equals(userId) && c.getPurpose() == purpose
                                    && c.getConsumedAt() == null && c.getCancelledAt() == null)
                            .findFirst();
                });
        when(codeRepository.findAllByUserIdAndConsumedAtIsNullAndCancelledAtIsNull(any()))
                .thenAnswer(inv -> {
                    Long userId = inv.getArgument(0);
                    return storedCodes.stream()
                            .filter(c -> c.getUserId().equals(userId)
                                    && c.getConsumedAt() == null && c.getCancelledAt() == null)
                            .toList();
                });
        when(codeRepository.findByUserIdAndPurposeAndCreatedAtAfterOrderByCreatedAtAsc(any(), any(), any()))
                .thenAnswer(inv -> {
                    Long userId = inv.getArgument(0);
                    VerificationCodePurpose purpose = inv.getArgument(1);
                    Instant cutoff = inv.getArgument(2);
                    return storedCodes.stream()
                            .filter(c -> c.getUserId().equals(userId) && c.getPurpose() == purpose
                                    && c.getCreatedAt().isAfter(cutoff))
                            .sorted((a, b) -> a.getCreatedAt().compareTo(b.getCreatedAt()))
                            .toList();
                });
        when(stateRepository.findById(any(AccountCodeStateId.class)))
                .thenAnswer(inv -> Optional.ofNullable(storedStates.get(inv.getArgument(0))));
        when(stateRepository.saveAndFlush(any(AccountCodeState.class))).thenAnswer(inv -> {
            AccountCodeState state = inv.getArgument(0);
            storedStates.put(new AccountCodeStateId(state.getUserId(), state.getPurpose()), state);
            return state;
        });

        service = new VerificationCodeService(
                codeRepository, stateRepository, encoder, clock, Duration.ofSeconds(60));
    }

    @Test
    void issuesSixDigitHashedCodeAndConsumesOnce() {
        String rawCode = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "Alice@Example.com");

        assertThat(rawCode).matches("\\d{6}");

        AccountVerificationCode stored = storedCodes.getFirst();
        assertThat(stored.getExpiresAt()).isEqualTo(START.plus(Duration.ofMinutes(10)));
        assertThat(stored.getCodeHash()).doesNotContain(rawCode);
        assertThat(stored.toString()).doesNotContain(stored.getCodeHash()).doesNotContain("alice@example.com");

        VerificationCodeStatus status = service.getStatus(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        assertThat(status.codePending()).isTrue();
        assertThat(status.resendAvailableAt()).isEqualTo(START.plusSeconds(60));
        assertThat(status.resendAfterSeconds()).isEqualTo(60L);

        service.verifyAndConsume(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "ALICE@example.com", rawCode);

        assertThat(stored.getConsumedAt()).isEqualTo(START);
        assertThatThrownBy(() -> service.verifyAndConsume(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", rawCode))
                .isInstanceOf(InvalidVerificationCodeException.class)
                .hasMessage(InvalidVerificationCodeException.MESSAGE);
    }

    @Test
    void rejectsExpiredCodeWithUniformMessageAndMarksItCancelled() {
        String rawCode = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        clock.advance(Duration.ofMinutes(10));

        assertThatThrownBy(() -> service.verifyAndConsume(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", rawCode))
                .isInstanceOf(InvalidVerificationCodeException.class)
                .hasMessage(InvalidVerificationCodeException.MESSAGE);

        assertThat(storedCodes.getFirst().getCancelledAt()).isEqualTo(START.plus(Duration.ofMinutes(10)));
    }

    @Test
    void isolatesCodesByAccountPurposeAndTargetEmail() {
        String rawCode = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");

        assertThatThrownBy(() -> service.verifyAndConsume(
                8L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", rawCode))
                .isInstanceOf(InvalidVerificationCodeException.class);

        assertThatThrownBy(() -> service.verifyAndConsume(
                7L, VerificationCodePurpose.EMAIL_CHANGE, "alice@example.com", rawCode))
                .isInstanceOf(InvalidVerificationCodeException.class);

        assertThatThrownBy(() -> service.verifyAndConsume(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "other@example.com", rawCode))
                .isInstanceOf(InvalidVerificationCodeException.class);
    }

    @Test
    void exhaustsCodeAfterThreeFailedAttemptsAndCancelsPreviousWithoutResettingAccumulatedFailures() {
        String first = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        String wrong = first.equals("000000") ? "111111" : "000000";

        for (int attempt = 1; attempt <= 3; attempt++) {
            assertThatThrownBy(() -> service.verifyAndConsume(
                    7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", wrong))
                    .isInstanceOf(InvalidVerificationCodeException.class);
        }
        assertThat(storedCodes.getFirst().getCancelledAt()).isNotNull();

        // Even the real first code now fails because 3 attempts exhausted it.
        assertThatThrownBy(() -> service.verifyAndConsume(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", first))
                .isInstanceOf(InvalidVerificationCodeException.class);

        clock.advance(Duration.ofSeconds(61));
        String second = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        assertThat(storedStates.get(new AccountCodeStateId(7L, VerificationCodePurpose.EMAIL_VERIFICATION))
                .getAccumulatedFailures()).isEqualTo(4);

        // Old code stays invalid; second code succeeds and resets accumulated failures.
        service.verifyAndConsume(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", second);
        assertThat(storedStates.get(new AccountCodeStateId(7L, VerificationCodePurpose.EMAIL_VERIFICATION))
                .getAccumulatedFailures()).isZero();
    }

    @Test
    void enforcesCooldownAndRollingHourlyLimitOfFiveCodes() {
        for (int i = 0; i < 5; i++) {
            if (i > 0) {
                clock.advance(Duration.ofSeconds(60));
            }
            service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        }

        // Immediate resend hits 60s cooldown.
        assertThatThrownBy(() -> service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com"))
                .isInstanceOf(VerificationRateLimitException.class)
                .satisfies(ex -> assertThat(((VerificationRateLimitException) ex).getRetryAfterSeconds())
                        .isEqualTo(60L));

        // After 60s cooldown, still blocked by the 5/hour rolling window until oldest + 60m.
        clock.advance(Duration.ofSeconds(61));
        assertThatThrownBy(() -> service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com"))
                .isInstanceOf(VerificationRateLimitException.class)
                .satisfies(ex -> assertThat(((VerificationRateLimitException) ex).getRetryAfterSeconds())
                        .isGreaterThan(3000L));

        // Once 1 hour passes since the first code, issuing succeeds again.
        clock.advance(Duration.ofMinutes(56));
        String sixth = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        assertThat(sixth).matches("\\d{6}");
    }

    @Test
    void locksPurposeForFifteenMinutesOnTenthFailureAndAllowsRetryAfterLockoutExpires() {
        String code = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        String wrong = code.equals("000000") ? "111111" : "000000";

        for (int attempt = 1; attempt <= 9; attempt++) {
            assertThatThrownBy(() -> service.verifyAndConsume(
                    7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", wrong))
                    .isInstanceOf(InvalidVerificationCodeException.class);
        }

        // 10th failure triggers immediate 15-minute lockout (429).
        assertThatThrownBy(() -> service.verifyAndConsume(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com", wrong))
                .isInstanceOf(VerificationRateLimitException.class)
                .satisfies(ex -> assertThat(((VerificationRateLimitException) ex).getRetryAfterSeconds())
                        .isEqualTo(900L));

        // Issuing a new code for this purpose is blocked during lockout, while another purpose stays unlocked.
        clock.advance(Duration.ofMinutes(2));
        assertThatThrownBy(() -> service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com"))
                .isInstanceOf(VerificationRateLimitException.class);
        assertThat(service.issueCode(7L, VerificationCodePurpose.EMAIL_CHANGE, "new@example.com"))
                .matches("\\d{6}");

        VerificationCodeStatus lockedStatus = service.getStatus(
                7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        assertThat(lockedStatus.lockedUntil()).isEqualTo(START.plus(Duration.ofMinutes(15)));
        assertThat(lockedStatus.lockedForSeconds()).isEqualTo(780L);
        assertThat(lockedStatus.codePending()).isFalse();

        // After 15 minutes, lockout lifts cleanly and a fresh code can be issued.
        clock.advance(Duration.ofMinutes(13));
        String afterLockout = service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        assertThat(afterLockout).matches("\\d{6}");
    }

    @Test
    void cancelsAllPendingCodesAcrossPurposesAndRunsLazyCleanup() {
        service.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com");
        service.issueCode(7L, VerificationCodePurpose.EMAIL_CHANGE, "new@example.com");

        service.cancelAllPending(7L);

        assertThat(storedCodes).allSatisfy(code -> assertThat(code.getCancelledAt()).isEqualTo(START));
        verify(codeRepository, org.mockito.Mockito.atLeastOnce())
                .deleteStaleForUser(eq(7L), eq(START.minus(Duration.ofHours(1))), eq(START));
    }
}
