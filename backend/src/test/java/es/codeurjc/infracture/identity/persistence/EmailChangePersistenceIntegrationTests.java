package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.EmailChangeService;
import es.codeurjc.infracture.identity.application.InvalidVerificationCodeException;
import es.codeurjc.infracture.identity.application.UserAlreadyExistsException;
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
class EmailChangePersistenceIntegrationTests {

    private static final String PASSWORD = "A secure change persistence 2026!";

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
            return new MutableClock(Instant.parse("2026-12-28T15:00:00Z"));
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
    private UserRepository userRepository;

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

    // Forces confirmChange past existsByEmail directly into PostgreSQL's uk_users_email_normalized constraint
    // via an uncommitted competing insert, proving Tx 1 rolls back cleanly and Tx 2 clears the dead pending code.
    @Test
    void handlesSimultaneousDatabaseUniqueConstraintCollisionAndClearsDeadPendingChange() throws Exception {
        User alice = userService.createVerifiedUser("race_uniq", "Race Uniq", "race.uniq@example.test", PASSWORD);
        String target = "taken.simultaneous@example.test";
        emailChangeService.requestChange(alice.getId(), target, PASSWORD);

        clock.advance(Duration.ofSeconds(61));
        String validCode = new TransactionTemplate(transactionManager).execute(status -> {
            User locked = userService.requireActiveLockedUser(alice.getId());
            return verificationCodeService.issueCode(locked.getId(), VerificationCodePurpose.EMAIL_CHANGE, target);
        });
        reset(mailSender);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage((Session) null));

        CountDownLatch competingInserted = new CountDownLatch(1);
        CountDownLatch commitCompeting = new CountDownLatch(1);

        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<?> competingTx = pool.submit(() -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> {
                        User bob = new User("race_bob", "$argon2id$stub", target, "Race Bob", UserRole.USER);
                        userRepository.saveAndFlush(bob);
                        competingInserted.countDown();
                        try {
                            assertThat(commitCompeting.await(10, TimeUnit.SECONDS)).isTrue();
                        } catch (InterruptedException _) {
                            Thread.currentThread().interrupt();
                        }
                    }));

            assertThat(competingInserted.await(5, TimeUnit.SECONDS)).isTrue();

            Future<Throwable> confirmFuture = pool.submit(() -> {
                try {
                    emailChangeService.confirmChange(alice.getId(), validCode);
                    return null;
                } catch (Throwable thrown) {
                    return thrown;
                }
            });

            // Wait until PostgreSQL shows confirmChange blocked on the competing uncommitted transaction's index lock.
            boolean blockedOnUniqueIndex = false;
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (System.nanoTime() < deadline) {
                Integer waiting = jdbc.queryForObject("""
                        SELECT COUNT(*) FROM pg_stat_activity
                        WHERE state = 'active'
                          AND wait_event_type = 'Lock'
                          AND query ILIKE '%update users%'
                        """, Integer.class);
                if (waiting != null && waiting >= 1) {
                    blockedOnUniqueIndex = true;
                    break;
                }
                awaitBriefly(20);
            }
            assertThat(blockedOnUniqueIndex).isTrue();

            commitCompeting.countDown();
            competingTx.get(10, TimeUnit.SECONDS);
            Throwable confirmError = confirmFuture.get(10, TimeUnit.SECONDS);

            assertThat(confirmError)
                    .isInstanceOf(UserAlreadyExistsException.class)
                    .hasMessage("Email is already in use");
        }

        User reloaded = userRepository.findById(alice.getId()).orElseThrow();
        assertThat(reloaded.getEmail()).isEqualTo("race.uniq@example.test");
        assertThat(reloaded.getTokenVersion()).isZero();
        assertThat(emailChangeService.getStatus(alice.getId()).pendingEmail()).isNull();

        Integer activeCodes = jdbc.queryForObject("""
                SELECT COUNT(*) FROM account_verification_codes
                WHERE user_id = ? AND purpose = 'EMAIL_CHANGE'
                  AND consumed_at IS NULL AND cancelled_at IS NULL
                """, Integer.class, alice.getId());
        assertThat(activeCodes).isZero();

        // Tx 1 rolled back before commit, so no warning email was dispatched.
        awaitBriefly(200);
        verify(mailSender, never()).send(any(MimeMessage.class));
    }

    @Test
    void allowsOnlyOneWinnerWhenTwoThreadsConfirmWithTheSameCodeSimultaneously() throws Exception {
        User alice = userService.createVerifiedUser("race_conf", "Race Conf", "race.conf@example.test", PASSWORD);
        String target = "race.conf.new@example.test";
        emailChangeService.requestChange(alice.getId(), target, PASSWORD);

        clock.advance(Duration.ofSeconds(61));
        String validCode = new TransactionTemplate(transactionManager).execute(status -> {
            User locked = userService.requireActiveLockedUser(alice.getId());
            return verificationCodeService.issueCode(locked.getId(), VerificationCodePurpose.EMAIL_CHANGE, target);
        });

        CountDownLatch mailSent = new CountDownLatch(1);
        reset(mailSender);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage((Session) null));
        doAnswer(inv -> {
            mailSent.countDown();
            return null;
        }).when(mailSender).send(any(MimeMessage.class));

        CountDownLatch holderAcquired = new CountDownLatch(1);
        CountDownLatch releaseHolder = new CountDownLatch(1);
        AtomicInteger successes = new AtomicInteger();
        AtomicInteger rejections = new AtomicInteger();

        try (ExecutorService pool = Executors.newFixedThreadPool(3)) {
            Future<?> holder = pool.submit(() -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> {
                        userRepository.findWithLockById(alice.getId()).orElseThrow();
                        holderAcquired.countDown();
                        try {
                            assertThat(releaseHolder.await(10, TimeUnit.SECONDS)).isTrue();
                        } catch (InterruptedException _) {
                            Thread.currentThread().interrupt();
                        }
                    }));

            assertThat(holderAcquired.await(5, TimeUnit.SECONDS)).isTrue();

            Future<?> first = pool.submit(() -> {
                try {
                    emailChangeService.confirmChange(alice.getId(), validCode);
                    successes.incrementAndGet();
                } catch (ConflictException | InvalidVerificationCodeException _) {
                    rejections.incrementAndGet();
                }
            });
            Future<?> second = pool.submit(() -> {
                try {
                    emailChangeService.confirmChange(alice.getId(), validCode);
                    successes.incrementAndGet();
                } catch (ConflictException | InvalidVerificationCodeException _) {
                    rejections.incrementAndGet();
                }
            });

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
                awaitBriefly(25);
            }
            assertThat(bothBlocked).isTrue();
            releaseHolder.countDown();

            holder.get(10, TimeUnit.SECONDS);
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);
        }

        assertThat(successes.get()).isEqualTo(1);
        assertThat(rejections.get()).isEqualTo(1);
        User reloaded = userRepository.findById(alice.getId()).orElseThrow();
        assertThat(reloaded.getEmail()).isEqualTo(target);
        assertThat(reloaded.getTokenVersion()).isEqualTo(1);
        assertThat(emailChangeService.getStatus(alice.getId()).pendingEmail()).isNull();
        assertThat(mailSent.await(5, TimeUnit.SECONDS)).isTrue();
        awaitBriefly(150);
        verify(mailSender, times(1)).send(any(MimeMessage.class));
    }

    private static void awaitBriefly(long millis) throws InterruptedException {
        new CountDownLatch(1).await(millis, TimeUnit.MILLISECONDS);
    }

    @Test
    void persistsFailedAttemptsAndLocksOutAcrossCodesWhileEndingPendingChangeOnThirdFailure() {
        User alice = userService.createVerifiedUser("persist_fail", "Persist Fail", "persist.fail@example.test",
                PASSWORD);

        for (int round = 0; round < 3; round++) {
            emailChangeService.requestChange(alice.getId(), "persist.new@example.test", PASSWORD);
            for (int attempt = 0; attempt < 3; attempt++) {
                assertThatThrownBy(() -> emailChangeService.confirmChange(alice.getId(), "000000"))
                        .isInstanceOf(InvalidVerificationCodeException.class);
            }
            // After the 3rd failure, the pending change ends automatically and cannot resend without password.
            assertThat(emailChangeService.getStatus(alice.getId()).pendingEmail()).isNull();
            assertThatThrownBy(() -> emailChangeService.resendCode(alice.getId()))
                    .isInstanceOf(ConflictException.class)
                    .hasMessage("No pending email change");
            clock.advance(Duration.ofSeconds(61));
        }

        // 10th accumulated failure triggers the 15-minute lockout.
        emailChangeService.requestChange(alice.getId(), "persist.new@example.test", PASSWORD);
        assertThatThrownBy(() -> emailChangeService.confirmChange(alice.getId(), "000000"))
                .isInstanceOf(VerificationRateLimitException.class);

        Timestamp lockedUntil = jdbc.queryForObject(
                "SELECT locked_until FROM account_code_states WHERE user_id = ? AND purpose = 'EMAIL_CHANGE'",
                Timestamp.class, alice.getId());
        assertThat(lockedUntil).isNotNull();
        assertThat(lockedUntil.toInstant()).isEqualTo(clock.instant().plus(Duration.ofMinutes(15)));
    }
}
