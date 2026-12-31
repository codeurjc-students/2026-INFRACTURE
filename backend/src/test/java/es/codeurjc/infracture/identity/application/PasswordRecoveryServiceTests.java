package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.api.RequestPasswordRecoveryDTO;
import es.codeurjc.infracture.identity.api.ResetPasswordDTO;
import es.codeurjc.infracture.identity.domain.AccountCodeState;
import es.codeurjc.infracture.identity.domain.AccountCodeStateId;
import es.codeurjc.infracture.identity.domain.AccountVerificationCode;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.AccountCodeStateRepository;
import es.codeurjc.infracture.identity.persistence.AccountVerificationCodeRepository;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.security.MutableClock;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.SimpleTransactionStatus;

class PasswordRecoveryServiceTests {

    private static final String VALID_PASSWORD = "A strong recovery password 2026!";

    private UserRepository userRepository;
    private UserService userService;
    private AccountVerificationCodeRepository codeRepository;
    private AccountCodeStateRepository stateRepository;
    private AccountMailService accountMailService;
    private PasswordPolicy passwordPolicy;
    private MutableClock clock;
    private CountingEncoder encoder;
    private VerificationCodeService verificationCodeService;
    private PasswordRecoveryService service;

    private final List<AccountVerificationCode> storedCodes = new ArrayList<>();
    private final Map<AccountCodeStateId, AccountCodeState> storedStates = new HashMap<>();

    @BeforeEach
    void setUp() {
        storedCodes.clear();
        storedStates.clear();
        clock = new MutableClock(Instant.parse("2026-12-30T10:00:00Z"));
        encoder = new CountingEncoder();
        passwordPolicy = new PasswordPolicy();
        accountMailService = mock(AccountMailService.class);
        userRepository = mock(UserRepository.class);

        codeRepository = mock(AccountVerificationCodeRepository.class);
        stateRepository = mock(AccountCodeStateRepository.class);
        wireInMemoryCodeRepositories();

        verificationCodeService = new VerificationCodeService(
                codeRepository, stateRepository, encoder, clock, Duration.ofSeconds(60));

        Validator validator = Validation.buildDefaultValidatorFactory().getValidator();
        userService = new UserService(
                userRepository, encoder, validator, passwordPolicy,
                mock(AccountExecutionControl.class), accountMailService, verificationCodeService, clock);
        when(userRepository.saveAndFlush(any(User.class))).thenAnswer(inv -> inv.getArgument(0));

        PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);
        when(txManager.getTransaction(any(TransactionDefinition.class))).thenReturn(new SimpleTransactionStatus());

        service = new PasswordRecoveryService(
                userRepository,
                userService,
                verificationCodeService,
                passwordPolicy,
                encoder,
                accountMailService,
                txManager,
                Duration.ofSeconds(60),
                Runnable::run);
        encoder.resetMatches();
    }

    @Test
    void rejectsMalformedOrBlankEmailBeforeDispatching() {
        assertThatThrownBy(() -> service.requestCode("not-an-email"))
                .isInstanceOf(ConstraintViolationException.class);
        assertThatThrownBy(() -> service.requestCode("   "))
                .isInstanceOf(ConstraintViolationException.class);
        verifyNoInteractions(userRepository, accountMailService);
    }

    @Test
    void suppressesCodesForUnknownUnverifiedAndDeactivatedAccountsWithUniformCooldown() {
        User unverified = user(2L, "unverified_user", "unverified@example.test", true, false, UserRole.USER);
        User deactivated = user(3L, "inactive_user", "inactive@example.test", false, true, UserRole.USER);
        when(userRepository.findWithLockByEmailIgnoreCase("unknown@example.test")).thenReturn(Optional.empty());
        when(userRepository.findWithLockByEmailIgnoreCase("unverified@example.test"))
                .thenReturn(Optional.of(unverified));
        when(userRepository.findWithLockByEmailIgnoreCase("inactive@example.test"))
                .thenReturn(Optional.of(deactivated));

        assertThat(service.requestCode("unknown@example.test")).isEqualTo(60L);
        assertThat(service.requestCode("unverified@example.test")).isEqualTo(60L);
        assertThat(service.requestCode("inactive@example.test")).isEqualTo(60L);

        assertThat(storedCodes).isEmpty();
        verifyNoInteractions(accountMailService);
    }

    @Test
    void issuesCodeForVerifiedActiveUserAndAdminAndSuppressesCooldownSilently() {
        User verified = user(1L, "alice", "alice@example.test", true, true, UserRole.USER);
        User admin = user(9L, "admin", "admin@example.test", true, true, UserRole.ADMIN);
        when(userRepository.findWithLockByEmailIgnoreCase("alice@example.test")).thenReturn(Optional.of(verified));
        when(userRepository.findWithLockByEmailIgnoreCase("admin@example.test")).thenReturn(Optional.of(admin));

        assertThat(service.requestCode("  ALICE@example.test ")).isEqualTo(60L);
        // Immediate repeat during 60s cooldown still returns 60 without throwing or sending another mail.
        assertThat(service.requestCode("alice@example.test")).isEqualTo(60L);
        assertThat(service.requestCode("admin@example.test")).isEqualTo(60L);

        assertThat(storedCodes).hasSize(2);
        // Exactly two mails total (one for alice, one for admin).
        ArgumentCaptor<User> recipients = ArgumentCaptor.forClass(User.class);
        verify(accountMailService, org.mockito.Mockito.times(2))
                .queuePasswordRecoveryCode(recipients.capture(), any(String.class));
        assertThat(recipients.getAllValues()).containsExactly(verified, admin);
    }

    @Test
    void rejectsWeakPasswordAndMalformedCodeBeforeLookingUpAccount() {
        assertThatThrownBy(() -> service.resetPassword("alice@example.test", "123456", "too-short"))
                .isInstanceOf(PasswordPolicyException.class);
        assertThatThrownBy(() -> service.resetPassword("alice@example.test", "123456", "alice@example.test"))
                .isInstanceOf(PasswordPolicyException.class);
        assertThatThrownBy(() -> service.resetPassword("alice@example.test", "abc", VALID_PASSWORD))
                .isInstanceOf(InvalidVerificationCodeException.class)
                .hasMessage("The code is invalid or has expired.");

        verifyNoInteractions(userRepository);
        assertThat(encoder.matchCount()).isZero();
    }

    @Test
    void runsExactlyOneHashComparisonOnEveryFailurePath() {
        User unverified = user(2L, "unverified_user", "unverified@example.test", true, false, UserRole.USER);
        User deactivated = user(3L, "inactive_user", "inactive@example.test", false, true, UserRole.USER);
        User verified = user(4L, "verified_user", "verified@example.test", true, true, UserRole.USER);
        when(userRepository.findWithLockByEmailIgnoreCase("unknown@example.test")).thenReturn(Optional.empty());
        when(userRepository.findWithLockByEmailIgnoreCase("unverified@example.test"))
                .thenReturn(Optional.of(unverified));
        when(userRepository.findWithLockByEmailIgnoreCase("inactive@example.test"))
                .thenReturn(Optional.of(deactivated));
        when(userRepository.findWithLockByEmailIgnoreCase("verified@example.test"))
                .thenReturn(Optional.of(verified));

        // 1) Unknown account
        assertSingleMatchFailure("unknown@example.test", "111111");
        // 2) Unverified account
        assertSingleMatchFailure("unverified@example.test", "111111");
        // 3) Deactivated account
        assertSingleMatchFailure("inactive@example.test", "111111");
        // 4) Eligible account with no active code
        assertSingleMatchFailure("verified@example.test", "111111");

        // 5) Eligible account with active code, wrong guess
        service.requestCode("verified@example.test");
        String issuedCode = lastSentCode();
        String wrong = issuedCode.equals("000000") ? "111111" : "000000";
        assertSingleMatchFailure("verified@example.test", wrong);

        // 6) Eligible account with expired code
        clock.advance(Duration.ofMinutes(11));
        assertSingleMatchFailure("verified@example.test", issuedCode);
    }

    @Test
    void anonymousResetsWithoutActiveCodeDoNotLockRecoveryWhileTenRealFailuresDoWithUniform400() {
        User alice = user(5L, "alice_lock", "alice.lock@example.test", true, true, UserRole.USER);
        when(userRepository.findWithLockByEmailIgnoreCase("alice.lock@example.test"))
                .thenReturn(Optional.of(alice));

        // Ten anonymous guesses when no recovery code is active must never lock recovery.
        for (int i = 0; i < 10; i++) {
            assertSingleMatchFailure("alice.lock@example.test", "999999");
        }
        assertThat(storedStates).isEmpty();

        // Owner can still request codes and hit real lockout at 10 accumulated failures across real codes.
        String fourthValidCode = null;
        int totalFailures = 0;
        for (int round = 0; round < 4; round++) {
            if (round > 0) {
                clock.advance(Duration.ofSeconds(61));
            }
            service.requestCode("alice.lock@example.test");
            String valid = lastSentCode();
            fourthValidCode = valid;
            String wrong = valid.equals("000000") ? "111111" : "000000";
            int tries = round < 3 ? 3 : 1;
            for (int t = 0; t < tries; t++) {
                // Even the 10th failure must return uniform InvalidVerificationCodeException (never 429).
                assertSingleMatchFailure("alice.lock@example.test", wrong);
                totalFailures++;
            }
        }
        assertThat(totalFailures).isEqualTo(10);
        AccountCodeState state = storedStates.get(
                new AccountCodeStateId(alice.getId(), VerificationCodePurpose.PASSWORD_RECOVERY));
        assertThat(state).isNotNull();
        assertThat(state.isLockedAt(clock.instant())).isTrue();

        // Even with the valid 4th code, recovery stays blocked with uniform 400 and dummy hash timing.
        assertSingleMatchFailure("alice.lock@example.test", fourthValidCode);
    }

    @Test
    void resetsPasswordRevokesSessionsCancelsPendingCodesAndQueuesRecoveryNotice() {
        User alice = user(6L, "alice_reset", "alice.reset@example.test", true, true, UserRole.USER);
        when(userRepository.findWithLockByEmailIgnoreCase("alice.reset@example.test"))
                .thenReturn(Optional.of(alice));

        verificationCodeService.issueCode(
                alice.getId(), VerificationCodePurpose.EMAIL_CHANGE, "alice.new@example.test");
        service.requestCode("alice.reset@example.test");
        String code = lastSentCode();
        int initialTokenVersion = alice.getTokenVersion();

        service.resetPassword("ALICE.RESET@example.test", code, VALID_PASSWORD);

        assertThat(alice.getTokenVersion()).isEqualTo(initialTokenVersion + 1);
        assertThat(encoder.matches(VALID_PASSWORD, alice.getEncodedPassword())).isTrue();
        assertThat(storedCodes)
                .filteredOn(c -> c.getPurpose() == VerificationCodePurpose.EMAIL_CHANGE)
                .singleElement()
                .satisfies(c -> assertThat(c.getCancelledAt()).isNotNull());
        verify(accountMailService).queuePasswordRecoveredNotice(alice);
        verify(accountMailService, never()).queuePasswordChangedNotice(any());
    }

    @Test
    void rejectsResetForUnverifiedOrDeactivatedAccountEvenWhenAnActiveRecoveryCodeExists() {
        User unverified = user(7L, "unver_code", "unver.code@example.test", true, false, UserRole.USER);
        User deactivated = user(8L, "deact_code", "deact.code@example.test", false, true, UserRole.USER);
        when(userRepository.findWithLockByEmailIgnoreCase("unver.code@example.test"))
                .thenReturn(Optional.of(unverified));
        when(userRepository.findWithLockByEmailIgnoreCase("deact.code@example.test"))
                .thenReturn(Optional.of(deactivated));

        String unverifiedCode = verificationCodeService.issueCode(
                unverified.getId(), VerificationCodePurpose.PASSWORD_RECOVERY, unverified.getEmail());
        String deactivatedCode = verificationCodeService.issueCode(
                deactivated.getId(), VerificationCodePurpose.PASSWORD_RECOVERY, deactivated.getEmail());

        assertSingleMatchFailure("unver.code@example.test", unverifiedCode);
        assertSingleMatchFailure("deact.code@example.test", deactivatedCode);
        assertThat(unverified.getEncodedPassword()).isEqualTo("encoded-old");
        assertThat(unverified.getTokenVersion()).isZero();
        assertThat(deactivated.getEncodedPassword()).isEqualTo("encoded-old");
        assertThat(deactivated.getTokenVersion()).isZero();
    }

    @Test
    void redactsSecretsInDtoToStringAndRejectsUnknownFields() {
        RequestPasswordRecoveryDTO req = new RequestPasswordRecoveryDTO("alice@example.test");
        assertThat(req.toString()).doesNotContain("alice@example.test");
        assertThatThrownBy(() -> req.rejectUnknownField("role", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);

        ResetPasswordDTO reset = new ResetPasswordDTO("alice@example.test", "123456", VALID_PASSWORD);
        assertThat(reset.toString())
                .isEqualTo("ResetPasswordDTO[]")
                .doesNotContain("123456")
                .doesNotContain(VALID_PASSWORD);
        assertThatThrownBy(() -> reset.rejectUnknownField("extra", true))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private void assertSingleMatchFailure(String email, String code) {
        encoder.resetMatches();
        assertThatThrownBy(() -> service.resetPassword(email, code, VALID_PASSWORD))
                .isInstanceOf(InvalidVerificationCodeException.class)
                .hasMessage("The code is invalid or has expired.");
        assertThat(encoder.matchCount()).isEqualTo(1);
    }

    private String lastSentCode() {
        ArgumentCaptor<String> captor = ArgumentCaptor.forClass(String.class);
        verify(accountMailService, org.mockito.Mockito.atLeastOnce())
                .queuePasswordRecoveryCode(any(User.class), captor.capture());
        return captor.getValue();
    }

    private User user(Long id, String username, String email, boolean active, boolean verified, UserRole role) {
        User user = new User(username, "encoded-old", email, "Test User", role);
        user.setId(id);
        user.setActive(active);
        if (verified) {
            user.markEmailVerified(clock.instant().minus(Duration.ofHours(1)));
        }
        return user;
    }

    private void wireInMemoryCodeRepositories() {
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
                    Long uid = inv.getArgument(0);
                    VerificationCodePurpose purpose = inv.getArgument(1);
                    return storedCodes.stream()
                            .filter(c -> c.getUserId().equals(uid) && c.getPurpose() == purpose
                                    && c.getConsumedAt() == null && c.getCancelledAt() == null)
                            .findFirst();
                });
        when(codeRepository.findAllByUserIdAndConsumedAtIsNullAndCancelledAtIsNull(any()))
                .thenAnswer(inv -> {
                    Long uid = inv.getArgument(0);
                    return storedCodes.stream()
                            .filter(c -> c.getUserId().equals(uid)
                                    && c.getConsumedAt() == null && c.getCancelledAt() == null)
                            .toList();
                });
        when(codeRepository.findByUserIdAndPurposeAndCreatedAtAfterOrderByCreatedAtAsc(any(), any(), any()))
                .thenAnswer(inv -> {
                    Long uid = inv.getArgument(0);
                    VerificationCodePurpose purpose = inv.getArgument(1);
                    Instant cutoff = inv.getArgument(2);
                    return storedCodes.stream()
                            .filter(c -> c.getUserId().equals(uid) && c.getPurpose() == purpose
                                    && c.getCreatedAt().isAfter(cutoff))
                            .sorted(Comparator.comparing(AccountVerificationCode::getCreatedAt))
                            .toList();
                });
        when(stateRepository.findById(any(AccountCodeStateId.class)))
                .thenAnswer(inv -> Optional.ofNullable(storedStates.get(inv.getArgument(0))));
        when(stateRepository.saveAndFlush(any(AccountCodeState.class))).thenAnswer(inv -> {
            AccountCodeState state = inv.getArgument(0);
            storedStates.put(new AccountCodeStateId(state.getUserId(), state.getPurpose()), state);
            return state;
        });
    }

    private static final class CountingEncoder implements PasswordEncoder {
        private final AtomicInteger matches = new AtomicInteger();

        @Override
        public String encode(CharSequence rawPassword) {
            return "hash:" + rawPassword;
        }

        @Override
        public boolean matches(CharSequence rawPassword, String encodedPassword) {
            matches.incrementAndGet();
            return ("hash:" + rawPassword).equals(encodedPassword);
        }

        int matchCount() {
            return matches.get();
        }

        void resetMatches() {
            matches.set(0);
        }
    }
}
