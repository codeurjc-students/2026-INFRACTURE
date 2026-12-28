package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.application.VerificationCodeService.VerificationCodeStatus;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class EmailChangeService {

    static final String NO_PENDING_CHANGE_MESSAGE = "No pending email change";
    static final String SAME_EMAIL_MESSAGE = "New email must be different from your current email";
    static final String EMAIL_IN_USE_MESSAGE = "Email is already in use";

    private final UserService userService;
    private final UserRepository userRepository;
    private final VerificationCodeService codeService;
    private final AccountMailService accountMailService;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public EmailChangeService(
            UserService userService,
            UserRepository userRepository,
            VerificationCodeService codeService,
            AccountMailService accountMailService,
            Clock clock,
            PlatformTransactionManager transactionManager) {
        this.userService = userService;
        this.userRepository = userRepository;
        this.codeService = codeService;
        this.accountMailService = accountMailService;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public record EmailChangeStatus(
            String pendingEmail,
            boolean codePending,
            Instant resendAvailableAt,
            Instant lockedUntil,
            long resendAfterSeconds,
            long lockedForSeconds) {
    }

    private record ConfirmAttempt(User user, RuntimeException failure) {
    }

    @Transactional(readOnly = true)
    public EmailChangeStatus getStatus(Long userId) {
        User user = userService.getUserById(userId);
        String pendingEmail = codeService.activeTargetEmail(user.getId(), VerificationCodePurpose.EMAIL_CHANGE)
                .orElse(null);
        return statusFor(user.getId(), pendingEmail);
    }

    // Checks the current password first so a stolen session cannot probe which emails exist.
    @Transactional
    public EmailChangeStatus requestChange(Long userId, String email, String currentPassword) {
        User user = userService.requireActiveLockedUser(userId);
        userService.requireCurrentPassword(user, currentPassword);

        String trimmed = email == null ? null : email.trim();
        userService.validateEmail(trimmed);

        if (user.getEmail().equalsIgnoreCase(trimmed)) {
            throw new InvalidDataException(SAME_EMAIL_MESSAGE);
        }
        if (userService.existsByEmail(trimmed)) {
            throw new UserAlreadyExistsException(EMAIL_IN_USE_MESSAGE);
        }

        String normalizedEmail = trimmed.toLowerCase(Locale.ROOT);
        String rawCode = codeService.issueCode(user.getId(), VerificationCodePurpose.EMAIL_CHANGE, normalizedEmail);
        accountMailService.queueEmailChangeCode(user, normalizedEmail, rawCode);
        return statusFor(user.getId(), normalizedEmail);
    }

    @Transactional(noRollbackFor = UserAlreadyExistsException.class)
    public EmailChangeStatus resendCode(Long userId) {
        User user = userService.requireActiveLockedUser(userId);
        String pendingEmail = codeService.activeTargetEmail(user.getId(), VerificationCodePurpose.EMAIL_CHANGE)
                .orElseThrow(() -> new ConflictException(NO_PENDING_CHANGE_MESSAGE));
        if (userService.existsByEmail(pendingEmail)) {
            codeService.cancelPending(user.getId(), VerificationCodePurpose.EMAIL_CHANGE);
            throw new UserAlreadyExistsException(EMAIL_IN_USE_MESSAGE);
        }
        String rawCode = codeService.issueCode(user.getId(), VerificationCodePurpose.EMAIL_CHANGE, pendingEmail);
        accountMailService.queueEmailChangeCode(user, pendingEmail, rawCode);
        return statusFor(user.getId(), pendingEmail);
    }

    public User confirmChange(Long userId, String rawCode) {
        ConfirmAttempt attempt;
        try {
            attempt = transactions.execute(status -> confirmInTransaction(userId, rawCode));
        } catch (UserAlreadyExistsException conflict) {
            clearPendingIfTaken(userId);
            throw conflict;
        }
        if (attempt == null) {
            throw new IllegalStateException("Email change confirmation produced no result");
        }
        if (attempt.failure() != null) {
            throw attempt.failure();
        }
        return attempt.user();
    }

    @Transactional
    public void cancelChange(Long userId) {
        User user = userService.requireActiveLockedUser(userId);
        codeService.cancelPending(user.getId(), VerificationCodePurpose.EMAIL_CHANGE);
    }

    private ConfirmAttempt confirmInTransaction(Long userId, String rawCode) {
        User user = userService.requireActiveLockedUser(userId);
        String pendingEmail = codeService.unclosedTargetEmail(user.getId(), VerificationCodePurpose.EMAIL_CHANGE)
                .orElseThrow(() -> new ConflictException(NO_PENDING_CHANGE_MESSAGE));
        try {
            codeService.verifyAndConsume(
                    user.getId(), VerificationCodePurpose.EMAIL_CHANGE, pendingEmail, rawCode);
        } catch (InvalidVerificationCodeException | VerificationRateLimitException failure) {
            return new ConfirmAttempt(null, failure);
        }
        if (userService.existsByEmail(pendingEmail)) {
            throw new UserAlreadyExistsException(EMAIL_IN_USE_MESSAGE);
        }
        String previousEmail = user.confirmEmailChange(pendingEmail, clock.instant());
        User saved = userService.saveValid(user);
        codeService.cancelAllPending(saved.getId());
        accountMailService.queueEmailChangedNotice(saved, previousEmail);
        return new ConfirmAttempt(saved, null);
    }

    private void clearPendingIfTaken(Long userId) {
        transactions.executeWithoutResult(status -> userRepository.findWithLockById(userId)
                .filter(User::isActive)
                .ifPresent(user -> codeService.activeTargetEmail(user.getId(), VerificationCodePurpose.EMAIL_CHANGE)
                        .filter(userService::existsByEmail)
                        .ifPresent(taken -> codeService.cancelPending(
                                user.getId(), VerificationCodePurpose.EMAIL_CHANGE))));
    }

    private EmailChangeStatus statusFor(Long userId, String pendingEmail) {
        VerificationCodeStatus status = codeService.getStatus(
                userId, VerificationCodePurpose.EMAIL_CHANGE, pendingEmail == null ? "" : pendingEmail);
        return new EmailChangeStatus(
                pendingEmail,
                pendingEmail != null && status.codePending(),
                status.resendAvailableAt(),
                status.lockedUntil(),
                status.resendAfterSeconds(),
                status.lockedForSeconds());
    }
}
