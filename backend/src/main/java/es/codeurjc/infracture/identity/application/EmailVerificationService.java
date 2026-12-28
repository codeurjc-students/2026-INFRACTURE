package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.application.VerificationCodeService.VerificationCodeStatus;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.ConflictException;
import java.time.Clock;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class EmailVerificationService {

    static final String ALREADY_VERIFIED_MESSAGE = "Email is already verified";

    private final UserService userService;
    private final UserRepository userRepository;
    private final VerificationCodeService codeService;
    private final AccountMailService accountMailService;
    private final Clock clock;

    public EmailVerificationService(
            UserService userService,
            UserRepository userRepository,
            VerificationCodeService codeService,
            AccountMailService accountMailService,
            Clock clock) {
        this.userService = userService;
        this.userRepository = userRepository;
        this.codeService = codeService;
        this.accountMailService = accountMailService;
        this.clock = clock;
    }

    public record EmailVerificationStatus(
            boolean emailVerified,
            boolean codePending,
            Instant resendAvailableAt,
            Instant lockedUntil,
            long resendAfterSeconds,
            long lockedForSeconds) {
    }

    @Transactional(readOnly = true)
    public EmailVerificationStatus getStatus(Long userId) {
        User user = userService.getUserById(userId);
        if (user.isEmailVerified()) {
            return new EmailVerificationStatus(true, false, null, null, 0L, 0L);
        }
        return unverifiedStatus(user);
    }

    @Transactional
    public EmailVerificationStatus requestCode(Long userId) {
        User user = userService.requireActiveLockedUser(userId);
        if (user.isEmailVerified()) {
            throw new ConflictException(ALREADY_VERIFIED_MESSAGE);
        }
        String rawCode = codeService.issueCode(
                user.getId(), VerificationCodePurpose.EMAIL_VERIFICATION, user.getEmail());
        accountMailService.queueEmailVerificationCode(user, rawCode);
        return unverifiedStatus(user);
    }

    private EmailVerificationStatus unverifiedStatus(User user) {
        VerificationCodeStatus status = codeService.getStatus(
                user.getId(), VerificationCodePurpose.EMAIL_VERIFICATION, user.getEmail());
        return new EmailVerificationStatus(
                false,
                status.codePending(),
                status.resendAvailableAt(),
                status.lockedUntil(),
                status.resendAfterSeconds(),
                status.lockedForSeconds());
    }

    @Transactional(noRollbackFor = { InvalidVerificationCodeException.class, VerificationRateLimitException.class })
    public User verifyEmail(Long userId, String rawCode) {
        User user = userService.requireActiveLockedUser(userId);
        if (user.isEmailVerified()) {
            throw new ConflictException(ALREADY_VERIFIED_MESSAGE);
        }
        codeService.verifyAndConsume(
                user.getId(), VerificationCodePurpose.EMAIL_VERIFICATION, user.getEmail(), rawCode);
        user.markEmailVerified(clock.instant());
        return userRepository.saveAndFlush(user);
    }
}
