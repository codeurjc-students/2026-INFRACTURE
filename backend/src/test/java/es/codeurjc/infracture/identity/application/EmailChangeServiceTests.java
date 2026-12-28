package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.EmailChangeService.EmailChangeStatus;
import es.codeurjc.infracture.identity.application.VerificationCodeService.VerificationCodeStatus;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import jakarta.validation.ConstraintViolationException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.SimpleTransactionStatus;

class EmailChangeServiceTests {

    private static final Instant NOW = Instant.parse("2026-12-28T15:00:00Z");

    private final UserService userService = mock(UserService.class);
    private final UserRepository userRepository = mock(UserRepository.class);
    private final VerificationCodeService codeService = mock(VerificationCodeService.class);
    private final AccountMailService mailService = mock(AccountMailService.class);
    private final PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);
    private final EmailChangeService service;

    EmailChangeServiceTests() {
        when(txManager.getTransaction(any(TransactionDefinition.class)))
                .thenAnswer(inv -> new SimpleTransactionStatus());
        this.service = new EmailChangeService(
                userService, userRepository, codeService, mailService, Clock.fixed(NOW, ZoneOffset.UTC), txManager);
    }

    @Test
    void returnsPendingStatusFromActiveCodeWithoutExposingCode() {
        User user = account("alice@example.com");
        when(userService.getUserById(7L)).thenReturn(user);
        when(codeService.activeTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE))
                .thenReturn(Optional.of("alice.new@example.com"));
        when(codeService.getStatus(7L, VerificationCodePurpose.EMAIL_CHANGE, "alice.new@example.com"))
                .thenReturn(new VerificationCodeStatus(true, NOW.plusSeconds(45), null, 45L, 0L));

        EmailChangeStatus status = service.getStatus(7L);

        assertThat(status.pendingEmail()).isEqualTo("alice.new@example.com");
        assertThat(status.codePending()).isTrue();
        assertThat(status.resendAfterSeconds()).isEqualTo(45L);
        assertThat(status.lockedForSeconds()).isZero();
    }

    @Test
    void returnsIdleStatusWhenNoActiveCodeExists() {
        User user = account("alice@example.com");
        when(userService.getUserById(7L)).thenReturn(user);
        when(codeService.activeTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE)).thenReturn(Optional.empty());
        when(codeService.getStatus(7L, VerificationCodePurpose.EMAIL_CHANGE, ""))
                .thenReturn(new VerificationCodeStatus(false, NOW.plusSeconds(20), null, 20L, 0L));

        EmailChangeStatus status = service.getStatus(7L);

        assertThat(status.pendingEmail()).isNull();
        assertThat(status.codePending()).isFalse();
        assertThat(status.resendAfterSeconds()).isEqualTo(20L);
    }

    @Test
    void checksCurrentPasswordBeforeSameEmailOrUniquenessChecks() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        doThrow(new InvalidDataException("Current password is incorrect"))
                .when(userService).requireCurrentPassword(user, "wrong");

        assertThatThrownBy(() -> service.requestChange(7L, "alice@example.com", "wrong"))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Current password is incorrect");
        assertThatThrownBy(() -> service.requestChange(7L, "bob@example.com", "wrong"))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Current password is incorrect");

        verify(userService, never()).existsByEmail(any());
        verifyNoInteractions(codeService, mailService);
    }

    @Test
    void rejectsInvalidOrSameCurrentEmailIgnoringCase() {
        User user = account("Alice@Example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        doThrow(new ConstraintViolationException("Email is required", Set.of()))
                .when(userService).validateEmail("");

        assertThatThrownBy(() -> service.requestChange(7L, "   ", "current"))
                .isInstanceOf(ConstraintViolationException.class);
        assertThatThrownBy(() -> service.requestChange(7L, "alice@example.com", "current"))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("New email must be different from your current email");

        verifyNoInteractions(codeService, mailService);
    }

    @Test
    void rejectsAlreadyTakenEmailWithoutIssuingCode() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(userService.existsByEmail("bob@example.com")).thenReturn(true);

        assertThatThrownBy(() -> service.requestChange(7L, " bob@example.com ", "current"))
                .isInstanceOf(UserAlreadyExistsException.class)
                .hasMessage("Email is already in use");

        verifyNoInteractions(codeService, mailService);
    }

    @Test
    void issuesNormalizedCodeAndQueuesMailWithoutChangingUserEmailYet() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(userService.existsByEmail("Alice.New@Example.com")).thenReturn(false);
        when(codeService.issueCode(7L, VerificationCodePurpose.EMAIL_CHANGE, "alice.new@example.com"))
                .thenReturn("654321");
        when(codeService.getStatus(7L, VerificationCodePurpose.EMAIL_CHANGE, "alice.new@example.com"))
                .thenReturn(new VerificationCodeStatus(true, NOW.plusSeconds(60), null, 60L, 0L));

        EmailChangeStatus status = service.requestChange(7L, " Alice.New@Example.com ", "current");

        assertThat(user.getEmail()).isEqualTo("alice@example.com");
        assertThat(user.getTokenVersion()).isZero();
        assertThat(status.pendingEmail()).isEqualTo("alice.new@example.com");
        assertThat(status.codePending()).isTrue();
        verify(mailService).queueEmailChangeCode(user, "alice.new@example.com", "654321");
    }

    @Test
    void resendsOnlyWhileActiveCodeExistsAndCancelsIfTakenMeanwhileWithoutMailing() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(codeService.activeTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE))
                .thenReturn(Optional.of("new@example.com"));
        when(userService.existsByEmail("new@example.com")).thenReturn(false);
        when(codeService.issueCode(7L, VerificationCodePurpose.EMAIL_CHANGE, "new@example.com"))
                .thenReturn("112233");
        when(codeService.getStatus(7L, VerificationCodePurpose.EMAIL_CHANGE, "new@example.com"))
                .thenReturn(new VerificationCodeStatus(true, NOW.plusSeconds(60), null, 60L, 0L));

        EmailChangeStatus status = service.resendCode(7L);

        assertThat(status.codePending()).isTrue();
        verify(mailService).queueEmailChangeCode(user, "new@example.com", "112233");

        when(userService.existsByEmail("new@example.com")).thenReturn(true);
        assertThatThrownBy(() -> service.resendCode(7L))
                .isInstanceOf(UserAlreadyExistsException.class)
                .hasMessage("Email is already in use");
        verify(codeService).cancelPending(7L, VerificationCodePurpose.EMAIL_CHANGE);
        verifyNoMoreInteractions(mailService);
    }

    @Test
    void rejectsResendAndConfirmWithConflictWhenNoActiveOrUnclosedCodeExists() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(codeService.activeTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE)).thenReturn(Optional.empty());
        when(codeService.unclosedTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.resendCode(7L))
                .isInstanceOf(ConflictException.class)
                .hasMessage("No pending email change");
        assertThatThrownBy(() -> service.confirmChange(7L, "123456"))
                .isInstanceOf(ConflictException.class)
                .hasMessage("No pending email change");
        verifyNoInteractions(mailService);
    }

    @Test
    void confirmsEmailChangeMarksVerifiedRevokesSessionsCancelsAllCodesAndQueuesOldAddressNotice() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(codeService.unclosedTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE))
                .thenReturn(Optional.of("alice.new@example.com"));
        when(userService.existsByEmail("alice.new@example.com")).thenReturn(false);
        when(userService.saveValid(user)).thenReturn(user);

        User updated = service.confirmChange(7L, "123456");

        assertThat(updated.getEmail()).isEqualTo("alice.new@example.com");
        assertThat(updated.isEmailVerified()).isTrue();
        assertThat(updated.getEmailVerifiedAt()).isEqualTo(NOW);
        assertThat(updated.getTokenVersion()).isEqualTo(1);
        verify(codeService).verifyAndConsume(7L, VerificationCodePurpose.EMAIL_CHANGE, "alice.new@example.com",
                "123456");
        verify(codeService).cancelAllPending(7L);
        verify(mailService).queueEmailChangedNotice(updated, "alice@example.com");
    }

    @Test
    void verifiesCodeFirstAndCancelsPendingCodeIfTakenMeanwhileOnConfirm() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(userRepository.findWithLockById(7L)).thenReturn(Optional.of(user));
        when(codeService.unclosedTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE))
                .thenReturn(Optional.of("taken@example.com"));
        when(codeService.activeTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE))
                .thenReturn(Optional.of("taken@example.com"));
        when(userService.existsByEmail("taken@example.com")).thenReturn(true);

        assertThatThrownBy(() -> service.confirmChange(7L, "123456"))
                .isInstanceOf(UserAlreadyExistsException.class)
                .hasMessage("Email is already in use");

        assertThat(user.getEmail()).isEqualTo("alice@example.com");
        assertThat(user.getTokenVersion()).isZero();
        verify(codeService).verifyAndConsume(7L, VerificationCodePurpose.EMAIL_CHANGE, "taken@example.com", "123456");
        verify(codeService).cancelPending(7L, VerificationCodePurpose.EMAIL_CHANGE);
        verifyNoInteractions(mailService);
    }

    @Test
    void rethrowsInvalidCodeAndRateLimitFailuresWithoutChangingEmail() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);
        when(codeService.unclosedTargetEmail(7L, VerificationCodePurpose.EMAIL_CHANGE))
                .thenReturn(Optional.of("new@example.com"));
        doThrow(new InvalidVerificationCodeException())
                .when(codeService).verifyAndConsume(7L, VerificationCodePurpose.EMAIL_CHANGE, "new@example.com",
                        "000000");

        assertThatThrownBy(() -> service.confirmChange(7L, "000000"))
                .isInstanceOf(InvalidVerificationCodeException.class);
        assertThat(user.getEmail()).isEqualTo("alice@example.com");
        assertThat(user.getTokenVersion()).isZero();
        verifyNoInteractions(mailService);

        doAnswer(inv -> {
            throw new VerificationRateLimitException("Too many failed attempts. Try again later.",
                    NOW.plusSeconds(900), NOW);
        }).when(codeService).verifyAndConsume(7L, VerificationCodePurpose.EMAIL_CHANGE, "new@example.com", "999999");

        assertThatThrownBy(() -> service.confirmChange(7L, "999999"))
                .isInstanceOf(VerificationRateLimitException.class);
        verifyNoInteractions(mailService);
    }

    @Test
    void cancelsOnlyEmailChangeCode() {
        User user = account("alice@example.com");
        when(userService.requireActiveLockedUser(7L)).thenReturn(user);

        service.cancelChange(7L);

        verify(codeService).cancelPending(7L, VerificationCodePurpose.EMAIL_CHANGE);
        verify(codeService, never()).cancelAllPending(any());
    }

    private static User account(String email) {
        User user = new User("alice", "hash", email, "Alice", UserRole.USER);
        user.setId(7L);
        return user;
    }
}
