package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.EmailChangeService;
import es.codeurjc.infracture.identity.application.InvalidVerificationCodeException;
import es.codeurjc.infracture.identity.application.PasswordPolicyException;
import es.codeurjc.infracture.identity.application.PasswordRecoveryService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.application.VerificationCodeService;
import es.codeurjc.infracture.identity.domain.AccountCodeState;
import es.codeurjc.infracture.identity.domain.AccountCodeStateId;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.security.MutableClock;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@TestPropertySource(locations = "classpath:admin-test.properties", properties = {
        "infracture.verification.resend-cooldown=60s" })
class PasswordRecoveryPersistenceIntegrationTests {

    private static final String INITIAL_PASSWORD = "Initial recovery password 2026!";
    private static final String NEW_PASSWORD = "Updated recovery password 2027!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @TestConfiguration
    static class ControlledClock {
        @Bean
        @Primary
        MutableClock testClock() {
            return new MutableClock(Instant.parse("2026-12-30T10:00:00Z"));
        }
    }

    @Autowired
    private MutableClock clock;

    @Autowired
    private UserService userService;

    @Autowired
    private EmailChangeService emailChangeService;

    @Autowired
    private VerificationCodeService verificationCodeService;

    @Autowired
    private PasswordRecoveryService passwordRecoveryService;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private AccountCodeStateRepository stateRepository;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @MockitoBean
    private JavaMailSender mailSender;

    @BeforeEach
    void resetMailMock() {
        reset(mailSender);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage((Session) null));
    }

    @Test
    void concurrentDoubleResetHasExactlyOneWinnerSingleTokenVersionBumpAndSingleNotice() throws Exception {
        User alice = userService.createVerifiedUser(
                "race_rec", "Race Rec", "race.rec@example.test", INITIAL_PASSWORD);
        String code = issueRecoveryCode(alice);
        int initialVersion = alice.getTokenVersion();

        CountDownLatch lockHeld = new CountDownLatch(1);
        CountDownLatch releaseLock = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            // Hold the users row lock so both resetPassword calls overlap genuinely on the row lock.
            Future<?> locker = pool.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(
                    status -> {
                        userRepository.findWithLockById(alice.getId()).orElseThrow();
                        lockHeld.countDown();
                        try {
                            releaseLock.await(10, TimeUnit.SECONDS);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                    }));
            assertThat(lockHeld.await(5, TimeUnit.SECONDS)).isTrue();

            AtomicInteger winners = new AtomicInteger();
            AtomicInteger rejected = new AtomicInteger();
            Runnable attempt = () -> {
                try {
                    passwordRecoveryService.resetPassword(alice.getEmail(), code, NEW_PASSWORD);
                    winners.incrementAndGet();
                } catch (InvalidVerificationCodeException expected) {
                    rejected.incrementAndGet();
                }
            };
            Future<?> first = pool.submit(attempt);
            Future<?> second = pool.submit(attempt);

            // Wait until both threads are actively blocked on PostgreSQL's row lock.
            boolean bothBlocked = false;
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (System.nanoTime() < deadline) {
                Integer waiting = jdbc.queryForObject(
                        "SELECT COUNT(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND state = 'active'",
                        Integer.class);
                if (waiting != null && waiting >= 2) {
                    bothBlocked = true;
                    break;
                }
                Thread.sleep(25);
            }
            assertThat(bothBlocked).isTrue();
            releaseLock.countDown();
            locker.get(10, TimeUnit.SECONDS);
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);

            assertThat(winners.get()).isEqualTo(1);
            assertThat(rejected.get()).isEqualTo(1);
        } finally {
            releaseLock.countDown();
            pool.shutdownNow();
        }

        User reloaded = userRepository.findById(alice.getId()).orElseThrow();
        assertThat(reloaded.getTokenVersion()).isEqualTo(initialVersion + 1);

        // Exactly one security notice mail is dispatched after commit.
        verify(mailSender, timeout(5000).times(1)).send(any(MimeMessage.class));
        Thread.sleep(150);
        verify(mailSender, times(1)).send(any(MimeMessage.class));
    }

    @Test
    void usernameClashRollbackKeepsCodeUnconsumedForSubsequentValidPassword() {
        // 16-char username containing upper, lower, digit and underscore passes static PasswordPolicy pre-check.
        String clashingUsername = "Recover_User2026";
        User alice = userService.createVerifiedUser(
                clashingUsername, "Alice Clash", "clash.rec@example.test", INITIAL_PASSWORD);
        String code = issueRecoveryCode(alice);

        assertThatThrownBy(() -> passwordRecoveryService.resetPassword(alice.getEmail(), code, clashingUsername))
                .isInstanceOf(PasswordPolicyException.class);

        // Transaction rolled back cleanly: code row still has consumed_at IS NULL and attempts = 0.
        Integer activeRows = jdbc.queryForObject(
                """
                SELECT COUNT(*) FROM account_verification_codes
                 WHERE user_id = ? AND purpose = 'PASSWORD_RECOVERY'
                   AND consumed_at IS NULL AND cancelled_at IS NULL AND attempts = 0
                """,
                Integer.class, alice.getId());
        assertThat(activeRows).isEqualTo(1);

        // Retrying with the exact same code and a valid password succeeds.
        passwordRecoveryService.resetPassword(alice.getEmail(), code, NEW_PASSWORD);
        User reloaded = userRepository.findById(alice.getId()).orElseThrow();
        assertThat(reloaded.getTokenVersion()).isEqualTo(1);
    }

    @Test
    void requestCodeReturnsImmediatelyEvenWhileUsersRowIsLocked() throws Exception {
        User alice = userService.createVerifiedUser(
                "async_rec", "Async Rec", "async.rec@example.test", INITIAL_PASSWORD);
        CountDownLatch lockHeld = new CountDownLatch(1);
        CountDownLatch releaseLock = new CountDownLatch(1);
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<?> locker = pool.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(
                    status -> {
                        userRepository.findWithLockById(alice.getId()).orElseThrow();
                        lockHeld.countDown();
                        try {
                            releaseLock.await(10, TimeUnit.SECONDS);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                    }));
            assertThat(lockHeld.await(5, TimeUnit.SECONDS)).isTrue();

            long startNanos = System.nanoTime();
            long cooldown = passwordRecoveryService.requestCode(alice.getEmail());
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);

            assertThat(cooldown).isEqualTo(60L);
            // Must return immediately without waiting for the locked users row.
            assertThat(elapsedMs).isLessThan(1000L);

            releaseLock.countDown();
            locker.get(10, TimeUnit.SECONDS);
        } finally {
            releaseLock.countDown();
            pool.shutdownNow();
        }
        // Once the lock releases, the async task issues and queues the recovery code email.
        verify(mailSender, timeout(5000).times(1)).send(any(MimeMessage.class));
    }

    @Test
    void passwordChangeEmailChangeAndDeactivationMarkRecoveryCodeCancelledAtInDatabase() {
        // 1) Password change cancels pending PASSWORD_RECOVERY code.
        User u1 = userService.createVerifiedUser("cancel_pw", "Cancel Pw", "cancel.pw@example.test", INITIAL_PASSWORD);
        issueRecoveryCode(u1);
        userService.changePassword(u1.getId(), INITIAL_PASSWORD, NEW_PASSWORD);
        assertCancelledAtSet(u1.getId());

        // 2) Confirmed email change cancels pending PASSWORD_RECOVERY code.
        User u2 = userService.createVerifiedUser("cancel_em", "Cancel Em", "cancel.em@example.test", INITIAL_PASSWORD);
        issueRecoveryCode(u2);
        String emailChangeCode = new TransactionTemplate(transactionManager).execute(status -> {
            User locked = userService.requireActiveLockedUser(u2.getId());
            return verificationCodeService.issueCode(
                    locked.getId(), VerificationCodePurpose.EMAIL_CHANGE, "cancel.em.new@example.test");
        });
        emailChangeService.confirmChange(u2.getId(), emailChangeCode);
        assertCancelledAtSet(u2.getId());

        // 3) Deactivation cancels pending PASSWORD_RECOVERY code.
        User u3 = userService.createVerifiedUser("cancel_da", "Cancel Da", "cancel.da@example.test", INITIAL_PASSWORD);
        issueRecoveryCode(u3);
        userService.deactivateAccount(u3.getId());
        assertCancelledAtSet(u3.getId());
    }

    @Test
    void persistsLockoutAfterTenRealCodeFailuresWhileIgnoringAnonymousResetsWithoutActiveCode() {
        User alice = userService.createVerifiedUser(
                "lock_persist", "Lock Persist", "lock.persist@example.test", INITIAL_PASSWORD);

        for (int i = 0; i < 10; i++) {
            assertThatThrownBy(() -> passwordRecoveryService.resetPassword(alice.getEmail(), "999999", NEW_PASSWORD))
                    .isInstanceOf(InvalidVerificationCodeException.class);
        }
        assertThat(stateRepository.findById(
                new AccountCodeStateId(alice.getId(), VerificationCodePurpose.PASSWORD_RECOVERY))).isEmpty();

        for (int round = 0; round < 4; round++) {
            if (round > 0) {
                clock.advance(Duration.ofSeconds(61));
            }
            String valid = issueRecoveryCode(alice);
            String wrong = valid.equals("000000") ? "111111" : "000000";
            int tries = round < 3 ? 3 : 1;
            for (int t = 0; t < tries; t++) {
                assertThatThrownBy(() -> passwordRecoveryService.resetPassword(alice.getEmail(), wrong, NEW_PASSWORD))
                        .isInstanceOf(InvalidVerificationCodeException.class);
            }
        }

        AccountCodeState state = stateRepository.findById(
                new AccountCodeStateId(alice.getId(), VerificationCodePurpose.PASSWORD_RECOVERY)).orElseThrow();
        assertThat(state.getAccumulatedFailures()).isZero();
        assertThat(state.getLockedUntil()).isEqualTo(clock.instant().plus(VerificationCodeService.LOCKOUT_DURATION));
    }

    private String issueRecoveryCode(User user) {
        return new TransactionTemplate(transactionManager).execute(status -> {
            User locked = userRepository.findWithLockById(user.getId()).orElseThrow();
            return verificationCodeService.issueCode(
                    locked.getId(), VerificationCodePurpose.PASSWORD_RECOVERY, locked.getEmail());
        });
    }

    private void assertCancelledAtSet(Long userId) {
        List<Timestamp> cancelledAt = jdbc.queryForList(
                "SELECT cancelled_at FROM account_verification_codes WHERE user_id = ? AND purpose = 'PASSWORD_RECOVERY'",
                Timestamp.class, userId);
        assertThat(cancelledAt).hasSize(1);
        assertThat(cancelledAt.getFirst()).isNotNull();
    }
}
