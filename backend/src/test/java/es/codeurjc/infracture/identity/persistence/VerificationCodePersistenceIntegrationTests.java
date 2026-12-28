package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.identity.application.EmailVerificationService;
import es.codeurjc.infracture.identity.application.InvalidVerificationCodeException;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.application.VerificationCodeService;
import es.codeurjc.infracture.identity.application.VerificationRateLimitException;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.security.MutableClock;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Properties;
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
@TestPropertySource("classpath:admin-test.properties")
class VerificationCodePersistenceIntegrationTests {

    private static final String PASSWORD = "A secure persistence password 2026!";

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
            return new MutableClock(Instant.parse("2026-12-27T12:00:00Z"));
        }
    }

    @Autowired
    private MutableClock clock;

    @Autowired
    private UserService userService;

    @Autowired
    private EmailVerificationService emailVerificationService;

    @Autowired
    private VerificationCodeService verificationCodeService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @MockitoBean
    private JavaMailSender mailSender;

    @BeforeEach
    void setUp() {
        reset(mailSender);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
    }

    @Test
    void storesArgon2HashOnlyAndMarksInitialAdminAndVerifiedHelperUsersVerifiedWithoutMail() {
        User admin = userRepository.findByUsername("infracture_admin").orElseThrow();
        assertThat(admin.isEmailVerified()).isTrue();

        User example = userService.createVerifiedUser("ex_verified", "Example Verified",
                "ex.verified@example.test", PASSWORD);
        assertThat(example.isEmailVerified()).isTrue();
        verify(mailSender, times(0)).send(any(MimeMessage.class));

        User registered = userService.registerUser("hash_user", "Hash User", "hash@example.test", PASSWORD);
        assertThat(registered.isEmailVerified()).isFalse();

        String storedHash = jdbc.queryForObject(
                "SELECT code_hash FROM account_verification_codes WHERE user_id = ?",
                String.class, registered.getId());
        assertThat(storedHash).startsWith("$argon2id$");
    }

    @Test
    void doesNotSendVerificationEmailWhenRegistrationTransactionRollsBackAfterRegisterUserReturns() throws Exception {
        CountDownLatch sent = new CountDownLatch(1);
        doAnswer(inv -> {
            sent.countDown();
            return null;
        }).when(mailSender).send(any(MimeMessage.class));

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            userService.registerUser("rb_user", "Rollback User", "rb@example.test", PASSWORD);
            status.setRollbackOnly();
        });

        assertThat(sent.await(300, TimeUnit.MILLISECONDS)).isFalse();
        verify(mailSender, times(0)).send(any(MimeMessage.class));
        assertThat(userRepository.existsByUsernameIgnoreCase("rb_user")).isFalse();
    }

    @Test
    void persistsFailedAttemptsCancellationAndLockoutThroughRealTransactionalProxy() {
        User user = userService.registerUser("persist_fail", "Persist Fail", "persist.fail@example.test", PASSWORD);

        // Fail 3 times -> exhausts and cancels the first code while persisting attempts = 3 and accumulated_failures =
        // 3.
        for (int attempt = 1; attempt <= 3; attempt++) {
            assertThatThrownBy(() -> emailVerificationService.verifyEmail(user.getId(), "000000"))
                    .isInstanceOf(InvalidVerificationCodeException.class);
        }

        Integer attempts = jdbc.queryForObject(
                "SELECT attempts FROM account_verification_codes WHERE user_id = ?", Integer.class, user.getId());
        Timestamp cancelledAt = jdbc.queryForObject(
                "SELECT cancelled_at FROM account_verification_codes WHERE user_id = ?", Timestamp.class, user.getId());
        Integer accumulated = jdbc.queryForObject(
                "SELECT accumulated_failures FROM account_code_states WHERE user_id = ? AND purpose = 'EMAIL_VERIFICATION'",
                Integer.class, user.getId());
        assertThat(attempts).isEqualTo(3);
        assertThat(cancelledAt).isNotNull();
        assertThat(accumulated).isEqualTo(3);

        // Fail 6 more times (total 9) -> still 400; 10th failure persists locked_until via noRollbackFor.
        for (int attempt = 4; attempt <= 9; attempt++) {
            assertThatThrownBy(() -> emailVerificationService.verifyEmail(user.getId(), "000000"))
                    .isInstanceOf(InvalidVerificationCodeException.class);
        }
        assertThatThrownBy(() -> emailVerificationService.verifyEmail(user.getId(), "000000"))
                .isInstanceOf(VerificationRateLimitException.class);

        Timestamp lockedUntil = jdbc.queryForObject(
                "SELECT locked_until FROM account_code_states WHERE user_id = ? AND purpose = 'EMAIL_VERIFICATION'",
                Timestamp.class, user.getId());
        assertThat(lockedUntil).isNotNull();
        assertThat(lockedUntil.toInstant()).isEqualTo(clock.instant().plus(Duration.ofMinutes(15)));
    }

    @Test
    void allowsOnlyOneWinnerWhenTwoThreadsUseTheSameCodeSimultaneously() throws Exception {
        User user = userService.createVerifiedUser("race_code", "Race Code", "race.code@example.test", PASSWORD);
        // Reset verification and issue a fresh code in a committed transaction so we know the plaintext code.
        String rawCode = new TransactionTemplate(transactionManager).execute(status -> {
            User locked = userService.requireActiveLockedUser(user.getId());
            locked.clearEmailVerification();
            userRepository.saveAndFlush(locked);
            return verificationCodeService.issueCode(
                    locked.getId(), VerificationCodePurpose.EMAIL_VERIFICATION, locked.getEmail());
        });

        // Hold a FOR UPDATE lock on the user row in a third transaction until both verify threads are genuinely
        // blocked.
        CountDownLatch holderAcquired = new CountDownLatch(1);
        CountDownLatch releaseHolder = new CountDownLatch(1);
        AtomicInteger successes = new AtomicInteger();
        AtomicInteger conflictsOrRejections = new AtomicInteger();

        try (ExecutorService pool = Executors.newFixedThreadPool(3)) {
            Future<?> holder =
                    pool.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(st -> {
                        userRepository.findWithLockById(user.getId()).orElseThrow();
                        holderAcquired.countDown();
                        try {
                            assertThat(releaseHolder.await(10, TimeUnit.SECONDS)).isTrue();
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                    }));

            assertThat(holderAcquired.await(5, TimeUnit.SECONDS)).isTrue();

            CountDownLatch bothSubmitted = new CountDownLatch(2);
            Future<?> first = pool.submit(() -> {
                bothSubmitted.countDown();
                try {
                    emailVerificationService.verifyEmail(user.getId(), rawCode);
                    successes.incrementAndGet();
                } catch (ConflictException | InvalidVerificationCodeException expected) {
                    conflictsOrRejections.incrementAndGet();
                }
            });
            Future<?> second = pool.submit(() -> {
                bothSubmitted.countDown();
                try {
                    emailVerificationService.verifyEmail(user.getId(), rawCode);
                    successes.incrementAndGet();
                } catch (ConflictException | InvalidVerificationCodeException expected) {
                    conflictsOrRejections.incrementAndGet();
                }
            });

            assertThat(bothSubmitted.await(5, TimeUnit.SECONDS)).isTrue();
            // Wait until PostgreSQL shows both competing sessions waiting on the user row lock.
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
            releaseHolder.countDown();

            holder.get(10, TimeUnit.SECONDS);
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);
        }

        assertThat(successes.get()).isEqualTo(1);
        assertThat(conflictsOrRejections.get()).isEqualTo(1);
        assertThat(userRepository.findById(user.getId()).orElseThrow().isEmailVerified()).isTrue();
    }

    @Test
    void lazyCleanupDeletesCancelledRowsOlderThanOneHourWhilePreservingRowsInsideTheRollingWindow() {
        User user = userService.createVerifiedUser("cleanup_user", "Cleanup User",
                "cleanup@example.test", PASSWORD);
        Instant now = clock.instant();
        Instant fiftyNineMinAgo = now.minus(Duration.ofMinutes(59));
        Instant sixtyOneMinAgo = now.minus(Duration.ofMinutes(61));

        jdbc.update("""
                INSERT INTO account_verification_codes
                    (user_id, purpose, target_email, code_hash, attempts, created_at, expires_at, cancelled_at)
                VALUES (?, 'EMAIL_VERIFICATION', 'cleanup@example.test', 'h59', 0, ?, ?, ?),
                       (?, 'EMAIL_VERIFICATION', 'cleanup@example.test', 'h61', 0, ?, ?, ?)
                """,
                user.getId(), Timestamp.from(fiftyNineMinAgo), Timestamp.from(fiftyNineMinAgo.plusSeconds(600)),
                Timestamp.from(fiftyNineMinAgo.plusSeconds(10)),
                user.getId(), Timestamp.from(sixtyOneMinAgo), Timestamp.from(sixtyOneMinAgo.plusSeconds(600)),
                Timestamp.from(sixtyOneMinAgo.plusSeconds(10)));

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            userService.requireActiveLockedUser(user.getId());
            verificationCodeService.cancelAllPending(user.getId());
        });

        assertThat(jdbc.queryForList(
                "SELECT code_hash FROM account_verification_codes WHERE user_id = ?", String.class, user.getId()))
                .containsExactly("h59");
    }

    @Test
    void accountDeletionCancelsPendingCodesWithoutDetachingUserAndCascadesOnRowRemoval() {
        User user = userService.registerUser("del_code", "Del Code", "del.code@example.test", PASSWORD);

        accountDeletionService.requestAccountDeletion(user.getId());

        // Proves User was not detached before flush (M2) and pending codes were cancelled.
        Boolean active = jdbc.queryForObject("SELECT active FROM users WHERE id = ?", Boolean.class, user.getId());
        Timestamp deletionRequested = jdbc.queryForObject(
                "SELECT deletion_requested_at FROM users WHERE id = ?", Timestamp.class, user.getId());
        Integer pendingCodes = jdbc.queryForObject(
                "SELECT COUNT(*) FROM account_verification_codes WHERE user_id = ? AND consumed_at IS NULL AND cancelled_at IS NULL",
                Integer.class, user.getId());
        assertThat(active).isFalse();
        assertThat(deletionRequested).isNotNull();
        assertThat(pendingCodes).isZero();

        // Deleting the user row cascades to verification code and state tables in PostgreSQL.
        new TransactionTemplate(transactionManager)
                .executeWithoutResult(status -> userRepository.deleteRow(user.getId()));
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM account_verification_codes WHERE user_id = ?", Integer.class, user.getId()))
                .isZero();
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM account_code_states WHERE user_id = ?", Integer.class, user.getId()))
                .isZero();
    }
}
