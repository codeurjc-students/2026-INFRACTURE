package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.EmailVerificationService.EmailVerificationStatus;
import es.codeurjc.infracture.identity.application.VerificationCodeService.VerificationCodeStatus;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.ConflictException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class EmailVerificationServiceTests {

    private static final Instant NOW = Instant.parse("2026-12-27T12:00:00Z");

    private final UserService userService = mock(UserService.class);
    private final UserRepository userRepository = mock(UserRepository.class);
    private final VerificationCodeService codeService = mock(VerificationCodeService.class);
    private final AccountMailService mailService = mock(AccountMailService.class);
    private final EmailVerificationService service = new EmailVerificationService(
            userService, userRepository, codeService, mailService, Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    void returnsVerifiedStatusWithoutQueryingCodesWhenAlreadyVerified() {
        User user = account(true);
        when(userService.getUserById(7L)).thenReturn(user);

        EmailVerificationStatus status = service.getStatus(7L);

        assertThat(status.emailVerified()).isTrue();
        assertThat(status.codePending()).isFalse();
        assertThat(status.resendAfterSeconds()).isZero();
        verifyNoInteractions(codeService);
    }

    @Test
    void returnsPendingCodeAndCooldownStatusForUnverifiedAccount() {
        User user = account(false);
        when(userService.getUserById(7L)).thenReturn(user);
        when(codeService.getStatus(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com"))
                .thenReturn(new VerificationCodeStatus(true, NOW.plusSeconds(42), null, 42L, 0L));

        EmailVerificationStatus status = service.getStatus(7L);

        assertThat(status.emailVerified()).isFalse();
        assertThat(status.codePending()).isTrue();
        assertThat(status.resendAfterSeconds()).isEqualTo(42L);
    }

    @Test
    void rejectsRequestAndVerifyWithConflictWhenAlreadyVerified() {
        User user = account(true);
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);

        assertThatThrownBy(() -> service.requestCode(7L))
                .isInstanceOf(ConflictException.class)
                .hasMessage("Email is already verified");
        assertThatThrownBy(() -> service.verifyEmail(7L, "123456"))
                .isInstanceOf(ConflictException.class)
                .hasMessage("Email is already verified");
        verifyNoInteractions(codeService, mailService);
    }

    @Test
    void issuesNewCodeQueuesMailAndReturnsResendWindow() {
        User user = account(false);
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(codeService.issueCode(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com"))
                .thenReturn("123456");
        when(codeService.getStatus(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com"))
                .thenReturn(new VerificationCodeStatus(true, NOW.plusSeconds(60), null, 60L, 0L));

        EmailVerificationStatus status = service.requestCode(7L);

        assertThat(status.emailVerified()).isFalse();
        assertThat(status.codePending()).isTrue();
        assertThat(status.resendAfterSeconds()).isEqualTo(60L);
        verify(mailService).queueEmailVerificationCode(user, "123456");
    }

    @Test
    void marksUserVerifiedAfterCodeMatches() {
        User user = account(false);
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(userRepository.saveAndFlush(user)).thenReturn(user);

        User verified = service.verifyEmail(7L, "123456");

        assertThat(verified.isEmailVerified()).isTrue();
        assertThat(verified.getEmailVerifiedAt()).isEqualTo(NOW);
        verify(codeService).verifyAndConsume(7L, VerificationCodePurpose.EMAIL_VERIFICATION, "alice@example.com",
                "123456");
        verify(userRepository).saveAndFlush(user);
    }

    private static User account(boolean verified) {
        User user = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        user.setId(7L);
        if (verified) {
            user.markEmailVerified(NOW.minusSeconds(3600));
        }
        return user;
    }
}
