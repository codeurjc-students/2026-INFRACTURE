package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.application.VerificationCodeService.VerificationCodeStatus;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class PasswordRecoveryService {

    private static final Logger log = LoggerFactory.getLogger(PasswordRecoveryService.class);
    private static final Pattern SIX_DIGITS = Pattern.compile("\\d{6}");
    private static final String DUMMY_CODE_SECRET = "infracture-password-recovery-dummy";

    private final UserRepository userRepository;
    private final UserService userService;
    private final VerificationCodeService codeService;
    private final PasswordPolicy passwordPolicy;
    private final PasswordEncoder passwordEncoder;
    private final AccountMailService accountMailService;
    private final TransactionTemplate transactions;
    private final Duration resendCooldown;
    private final Executor requestExecutor;
    private final ExecutorService ownedExecutor;
    private final String dummyCodeHash;

    @Autowired
    public PasswordRecoveryService(
            UserRepository userRepository,
            UserService userService,
            VerificationCodeService codeService,
            PasswordPolicy passwordPolicy,
            PasswordEncoder passwordEncoder,
            AccountMailService accountMailService,
            PlatformTransactionManager transactionManager,
            @Value("${infracture.verification.resend-cooldown:60s}") Duration resendCooldown) {
        this(
                userRepository,
                userService,
                codeService,
                passwordPolicy,
                passwordEncoder,
                accountMailService,
                transactionManager,
                resendCooldown,
                createBoundedExecutor());
    }

    PasswordRecoveryService(
            UserRepository userRepository,
            UserService userService,
            VerificationCodeService codeService,
            PasswordPolicy passwordPolicy,
            PasswordEncoder passwordEncoder,
            AccountMailService accountMailService,
            PlatformTransactionManager transactionManager,
            Duration resendCooldown,
            Executor requestExecutor) {
        this.userRepository = userRepository;
        this.userService = userService;
        this.codeService = codeService;
        this.passwordPolicy = passwordPolicy;
        this.passwordEncoder = passwordEncoder;
        this.accountMailService = accountMailService;
        this.transactions = new TransactionTemplate(transactionManager);
        this.resendCooldown = resendCooldown;
        this.requestExecutor = requestExecutor;
        this.ownedExecutor = requestExecutor instanceof ExecutorService service ? service : null;
        this.dummyCodeHash = passwordEncoder.encode(DUMMY_CODE_SECRET);
    }

    private static final int MAX_QUEUED_CODE_REQUESTS = 100;

    private static ExecutorService createBoundedExecutor() {
        return new ThreadPoolExecutor(
                2,
                2,
                0L,
                TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(MAX_QUEUED_CODE_REQUESTS),
                runnable -> {
                    Thread thread = new Thread(runnable, "password-recovery-code");
                    thread.setDaemon(true);
                    return thread;
                });
    }

    private record ResetOutcome(boolean succeeded, boolean argonRan) {
        static ResetOutcome ok() {
            return new ResetOutcome(true, true);
        }

        static ResetOutcome failedWithHash() {
            return new ResetOutcome(false, true);
        }

        static ResetOutcome failedWithoutHash() {
            return new ResetOutcome(false, false);
        }
    }

    public long requestCode(String rawEmail) {
        String trimmed = rawEmail == null ? "" : rawEmail.trim();
        userService.validateEmail(trimmed);
        String normalizedEmail = trimmed.toLowerCase(Locale.ROOT);

        // Dispatch after returning 202 so DB writes and Argon2 encoding do not leak account eligibility in latency.
        try {
            requestExecutor.execute(() -> processCodeRequest(normalizedEmail));
        } catch (RejectedExecutionException exception) {
            log.warn("Password recovery code request skipped (executor busy or shutting down)");
        }
        return Math.max(0L, resendCooldown.toSeconds());
    }

    void processCodeRequest(String normalizedEmail) {
        try {
            transactions.executeWithoutResult(status -> issueIfEligible(normalizedEmail));
        } catch (VerificationRateLimitException ignored) {
            log.debug("Password recovery code request suppressed by rate limit");
        } catch (RuntimeException exception) {
            log.warn("Password recovery code request failed: {}", exception.getClass().getSimpleName());
        }
    }

    private void issueIfEligible(String normalizedEmail) {
        Optional<User> candidate = userRepository.findWithLockByEmailIgnoreCase(normalizedEmail);
        if (candidate.isEmpty()) {
            return;
        }
        User user = candidate.get();
        if (!user.isActive() || !user.isEmailVerified()) {
            return;
        }
        String rawCode = codeService.issueCode(
                user.getId(), VerificationCodePurpose.PASSWORD_RECOVERY, user.getEmail());
        accountMailService.queuePasswordRecoveryCode(user, rawCode);
    }

    public void resetPassword(String rawEmail, String rawCode, String newPassword) {
        String trimmedEmail = rawEmail == null ? "" : rawEmail.trim();
        userService.validateEmail(trimmedEmail);
        passwordPolicy.validate(newPassword, null, trimmedEmail, null);

        if (rawCode == null || !SIX_DIGITS.matcher(rawCode).matches()) {
            throw new InvalidVerificationCodeException();
        }

        String normalizedEmail = trimmedEmail.toLowerCase(Locale.ROOT);
        ResetOutcome outcome = transactions.execute(
                status -> resetInTransaction(normalizedEmail, rawCode, newPassword));

        if (outcome == null || !outcome.succeeded()) {
            if (outcome == null || !outcome.argonRan()) {
                passwordEncoder.matches(rawCode, dummyCodeHash);
            }
            throw new InvalidVerificationCodeException();
        }
    }

    private ResetOutcome resetInTransaction(String normalizedEmail, String rawCode, String newPassword) {
        Optional<User> candidate = userRepository.findWithLockByEmailIgnoreCase(normalizedEmail);
        if (candidate.isEmpty()) {
            return ResetOutcome.failedWithoutHash();
        }
        User user = candidate.get();
        if (!user.isActive() || !user.isEmailVerified()) {
            return ResetOutcome.failedWithoutHash();
        }

        VerificationCodeStatus codeStatus = codeService.getStatus(
                user.getId(), VerificationCodePurpose.PASSWORD_RECOVERY, user.getEmail());
        // Only consume attempts when an active, unlocked code exists so anonymous callers cannot lock recovery
        // unprompted.
        if (!codeStatus.codePending() || codeStatus.lockedUntil() != null) {
            return ResetOutcome.failedWithoutHash();
        }

        try {
            codeService.verifyAndConsume(
                    user.getId(), VerificationCodePurpose.PASSWORD_RECOVERY, user.getEmail(), rawCode);
        } catch (InvalidVerificationCodeException | VerificationRateLimitException failure) {
            // Returning cleanly commits the recorded attempt, 3rd-attempt cancellation or 10th-attempt lockout.
            return ResetOutcome.failedWithHash();
        }

        String validPassword = passwordPolicy.validate(
                newPassword, user.getUsername(), user.getEmail(), user.getDisplayName());

        user.setEncodedPassword(passwordEncoder.encode(validPassword));
        user.revokeSessions();
        User saved = userService.saveValid(user);
        codeService.cancelAllPending(saved.getId());
        accountMailService.queuePasswordRecoveredNotice(saved);
        return ResetOutcome.ok();
    }

    @PreDestroy
    void shutdown() {
        if (ownedExecutor != null) {
            ownedExecutor.shutdownNow();
        }
    }
}
