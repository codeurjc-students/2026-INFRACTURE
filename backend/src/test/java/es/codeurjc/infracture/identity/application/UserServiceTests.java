package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.ArgumentCaptor;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.dao.DataIntegrityViolationException;

class UserServiceTests {

    private static final ValidatorFactory VALIDATORS = Validation.buildDefaultValidatorFactory();
    private static final String PASSWORD = "  A secure passphrase 2026!  ";
    private static final Instant NOW = Instant.parse("2026-12-27T12:00:00Z");

    private final UserRepository repository = mock(UserRepository.class);
    private final PasswordEncoder encoder = mock(PasswordEncoder.class);
    private final AccountExecutionControl executionControl = mock(AccountExecutionControl.class);
    private final AccountMailService accountMailService = mock(AccountMailService.class);
    private final VerificationCodeService verificationCodeService = mock(VerificationCodeService.class);
    private final UserService service = new UserService(repository, encoder, VALIDATORS.getValidator(),
            new PasswordPolicy(), executionControl, accountMailService, verificationCodeService,
            Clock.fixed(NOW, ZoneOffset.UTC));

    @AfterAll
    static void closeValidatorFactory() {
        VALIDATORS.close();
    }

    @Test
    void findsAccountByNormalizedEmailRatherThanUsername() {
        User account = new User("alice", "stored-hash", "alice@example.com", "Alice", UserRole.USER);
        when(repository.findByEmailIgnoreCase("alice@example.com")).thenReturn(Optional.of(account));

        assertThat(service.getUserByEmail(" ALICE@EXAMPLE.COM ")).isSameAs(account);
        verify(repository).findByEmailIgnoreCase("alice@example.com");
    }

    @Test
    void createsInitialAdministratorWithEncodedPassword() {
        when(encoder.encode(PASSWORD)).thenReturn("encoded-admin-hash");
        when(repository.saveAndFlush(any(User.class))).thenAnswer(invocation -> invocation.getArgument(0));

        service.initializeAdmin("alice", "Alice", "alice@example.com", PASSWORD);

        ArgumentCaptor<User> saved = ArgumentCaptor.forClass(User.class);
        verify(repository).saveAndFlush(saved.capture());
        assertThat(saved.getValue().getRole()).isEqualTo(UserRole.ADMIN);
        assertThat(saved.getValue().getEncodedPassword()).isEqualTo("encoded-admin-hash");
        assertThat(saved.getValue().isEmailVerified()).isTrue();
        assertThat(saved.getValue().getEmailVerifiedAt()).isEqualTo(NOW);
        verifyNoInteractions(accountMailService, verificationCodeService);
    }

    @Test
    void createsVerifiedExampleAccountWithoutSendingMail() {
        when(encoder.encode(PASSWORD)).thenReturn("encoded-example-hash");
        when(repository.saveAndFlush(any(User.class))).thenAnswer(invocation -> invocation.getArgument(0));

        User saved = service.createVerifiedUser("marta", "Marta", "marta@example.com", PASSWORD);

        assertThat(saved.getRole()).isEqualTo(UserRole.USER);
        assertThat(saved.isEmailVerified()).isTrue();
        assertThat(saved.getEmailVerifiedAt()).isEqualTo(NOW);
        verifyNoInteractions(accountMailService, verificationCodeService);
    }

    @Test
    void leavesExistingAdministratorUntouchedEvenWithoutConfiguration() {
        when(repository.existsByRole(UserRole.ADMIN)).thenReturn(true);

        service.initializeAdmin(null, null, null, null);

        verify(repository, never()).save(any());
        verifyNoInteractions(encoder);
    }

    @Test
    void normalizesRegistrationAndAssignsServerControlledFields() {
        when(encoder.encode(PASSWORD)).thenReturn("encoded-hash");
        when(repository.saveAndFlush(any(User.class))).thenAnswer(invocation -> {
            User user = invocation.getArgument(0);
            user.setId(42L);
            return user;
        });
        when(verificationCodeService.issueCode(42L, VerificationCodePurpose.EMAIL_VERIFICATION, "ALICE@EXAMPLE.COM"))
                .thenReturn("654321");

        User saved = service.registerUser(" ALICE ", "  A\u0301lice O’Neill-Sáez  ", " ALICE@EXAMPLE.COM ", PASSWORD);

        assertThat(saved.getId()).isEqualTo(42L);
        assertThat(saved.getUsername()).isEqualTo("alice");
        assertThat(saved.getEmail()).isEqualTo("ALICE@EXAMPLE.COM");
        assertThat(saved.getDisplayName()).isEqualTo("Álice O’Neill-Sáez");
        assertThat(saved.getEncodedPassword()).isEqualTo("encoded-hash");
        assertThat(saved.getRole()).isEqualTo(UserRole.USER);
        assertThat(saved.isActive()).isTrue();
        assertThat(saved.isEmailVerified()).isFalse();
        assertThat(saved.getAvatarKey()).isNull();
        verify(repository).saveAndFlush(saved);
        verify(repository).existsByUsernameIgnoreCase("alice");
        verify(repository).existsByEmailIgnoreCase("alice@example.com");
        verify(accountMailService).queueEmailVerificationCode(saved, "654321");
    }

    @ParameterizedTest
    @MethodSource("invalidFields")
    void rejectsInvalidAccountFieldsBeforeHashingOrSaving(String username, String displayName, String email,
            String field) {
        assertThatThrownBy(() -> service.registerUser(username, displayName, email, PASSWORD))
                .isInstanceOf(ConstraintViolationException.class)
                .hasMessageContaining(field);
        verifyNoInteractions(repository, encoder);
    }

    static Stream<Arguments> invalidFields() {
        return Stream.of(
                Arguments.of("alice-smith", "Alice", "alice@example.com", "username"),
                Arguments.of("a".repeat(21), "Alice", "alice@example.com", "username"),
                Arguments.of("alice", "   ", "alice@example.com", "displayName"),
                Arguments.of("alice", "a".repeat(31), "alice@example.com", "displayName"),
                Arguments.of("alice", "Alice 😀", "alice@example.com", "displayName"),
                Arguments.of("alice", "Alice", "not-an-email", "email"));
    }

    @ParameterizedTest
    @CsvSource({ "true, false", "false, true" })
    void rejectsExistingUsernameOrEmailBeforeHashing(boolean usernameExists, boolean emailExists) {
        when(repository.existsByUsernameIgnoreCase("alice")).thenReturn(usernameExists);
        when(repository.existsByEmailIgnoreCase("alice@example.com")).thenReturn(emailExists);

        assertThatThrownBy(() -> registerValidUser()).isInstanceOf(UserAlreadyExistsException.class);

        verifyNoInteractions(encoder);
        verify(repository, never()).save(any());
    }

    @Test
    void preservesIntegrityFailuresUnrelatedToDuplicateIdentifiers() {
        DataIntegrityViolationException failure = new DataIntegrityViolationException("Other database constraint");
        when(repository.saveAndFlush(any(User.class))).thenThrow(failure);

        assertThatThrownBy(() -> registerValidUser()).isSameAs(failure);
    }

    private User registerValidUser() {
        return service.registerUser("alice", "Alice", "alice@example.com", PASSWORD);
    }

    private User storedAccount() {
        User account = new User("alice", "stored-hash", "alice@example.com", "Alice", UserRole.USER);
        account.setId(7L);
        when(repository.findWithLockById(7L)).thenReturn(Optional.of(account));
        when(repository.saveAndFlush(account)).thenReturn(account);
        return account;
    }

    @Test
    void updatesNormalizedProfileWithoutTouchingTheSessions() {
        User account = storedAccount();

        service.updateProfile(7L, "  Alice Cooper ", " ALICE_2 ", null);

        assertThat(account.getDisplayName()).isEqualTo("Alice Cooper");
        assertThat(account.getUsername()).isEqualTo("alice_2");
        assertThat(account.getTokenVersion()).isZero();
        verify(repository).saveAndFlush(account);
    }

    @Test
    void keepsTheProfileFieldThatIsNotSent() {
        User account = storedAccount();

        service.updateProfile(7L, null, "alice_2", null);

        assertThat(account.getDisplayName()).isEqualTo("Alice");
        assertThat(account.getUsername()).isEqualTo("alice_2");
    }

    @Test
    void writesKeepsAndClearsTheBio() {
        User account = storedAccount();

        service.updateProfile(7L, null, null, "  I break caches ");
        assertThat(account.getBio()).isEqualTo("I break caches");
        service.updateProfile(7L, "Alice", null, null);
        assertThat(account.getBio()).isEqualTo("I break caches");
        service.updateProfile(7L, null, null, "  ");
        assertThat(account.getBio()).isNull();

        // An emoji is one character, although it takes two in Java.
        service.updateProfile(7L, null, null, "🔥".repeat(160));
        assertThatThrownBy(() -> service.updateProfile(7L, null, null, "🔥".repeat(161)))
                .isInstanceOf(ConstraintViolationException.class).hasMessageContaining("160 characters");
    }

    @Test
    void rejectsAnInvalidProfileWithoutSavingIt() {
        storedAccount();

        assertThatThrownBy(() -> service.updateProfile(7L, "Alice", "no spaces allowed", null))
                .isInstanceOf(ConstraintViolationException.class);

        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void reportsAUsernameOfAnotherAccountAsAConflict() {
        storedAccount();
        when(repository.saveAndFlush(any())).thenThrow(uniqueIndexFailure("uk_users_username_normalized"));

        assertThatThrownBy(() -> service.updateProfile(7L, null, "BOB", null))
                .isInstanceOf(UserAlreadyExistsException.class).hasMessage("Username is already in use");
    }

    @Test
    void keepsAnyOtherDatabaseFailureAsItIs() {
        storedAccount();
        DataIntegrityViolationException failure = uniqueIndexFailure("another_constraint");
        when(repository.saveAndFlush(any())).thenThrow(failure);

        assertThatThrownBy(() -> service.updateProfile(7L, null, "bob", null)).isSameAs(failure);
    }

    private static DataIntegrityViolationException uniqueIndexFailure(String index) {
        return new DataIntegrityViolationException("could not execute statement",
                new IllegalStateException("duplicate key value violates unique constraint \"" + index + "\""));
    }

    @Test
    void changesTheEmailOnceTheCurrentPasswordIsConfirmedAndRevokesSessionsOnce() {
        User account = storedAccount();
        account.markEmailVerified(NOW);
        when(encoder.matches("current", "stored-hash")).thenReturn(true);

        service.changeEmail(7L, " New@Example.com ", "current");

        assertThat(account.getEmail()).isEqualTo("New@Example.com");
        assertThat(account.getTokenVersion()).isEqualTo(1);
        assertThat(account.isEmailVerified()).isFalse();
        verify(verificationCodeService).cancelAllPending(7L);
        verifyNoInteractions(accountMailService);
    }

    @Test
    void keepsVerificationWhenOnlyEmailCasingChanges() {
        User account = storedAccount();
        account.markEmailVerified(NOW);
        when(encoder.matches("current", "stored-hash")).thenReturn(true);

        service.changeEmail(7L, "ALICE@example.com", "current");

        assertThat(account.isEmailVerified()).isTrue();
        verifyNoInteractions(verificationCodeService);
    }

    @Test
    void keepsTheSessionsWhenTheEmailIsTheSame() {
        User account = storedAccount();
        account.markEmailVerified(NOW);
        when(encoder.matches("current", "stored-hash")).thenReturn(true);

        service.changeEmail(7L, "alice@example.com", "current");

        assertThat(account.getTokenVersion()).isZero();
        assertThat(account.isEmailVerified()).isTrue();
        verifyNoInteractions(verificationCodeService);
    }

    // Checking the password first keeps a stolen session from probing which emails exist.
    @Test
    void rejectsAWrongPasswordBeforeLookingAtTheNewEmail() {
        User account = storedAccount();
        when(encoder.matches("wrong", "stored-hash")).thenReturn(false);

        assertThatThrownBy(() -> service.changeEmail(7L, "bob@example.com", "wrong"))
                .isInstanceOf(InvalidDataException.class).hasMessage("Current password is incorrect");

        assertThat(account.getEmail()).isEqualTo("alice@example.com");
        assertThat(account.getTokenVersion()).isZero();
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void rejectsAMissingCurrentPassword() {
        storedAccount();

        assertThatThrownBy(() -> service.changePassword(7L, null, "Another secure password 2027!"))
                .isInstanceOf(InvalidDataException.class);
        verifyNoInteractions(encoder, accountMailService);
    }

    @Test
    void reportsAnEmailOfAnotherAccountAsAConflict() {
        storedAccount();
        when(encoder.matches("current", "stored-hash")).thenReturn(true);
        when(repository.saveAndFlush(any())).thenThrow(uniqueIndexFailure("uk_users_email_normalized"));

        assertThatThrownBy(() -> service.changeEmail(7L, "BOB@example.com", "current"))
                .isInstanceOf(UserAlreadyExistsException.class).hasMessage("Email is already in use");
    }

    @Test
    void changesThePasswordComparingTheCurrentOneInNormalizedFormAndRevokesSessionsOnce() {
        User account = storedAccount();
        when(encoder.matches("un bosque con caf\u00e9", "stored-hash")).thenReturn(true);
        when(encoder.encode("Another secure password 2027!")).thenReturn("new-hash");

        service.changePassword(7L, "un bosque con cafe\u0301", "Another secure password 2027!");

        assertThat(account.getEncodedPassword()).isEqualTo("new-hash");
        assertThat(account.getTokenVersion()).isEqualTo(1);
        verify(verificationCodeService).cancelAllPending(7L);
        verify(accountMailService).queuePasswordChangedNotice(account);
    }

    @Test
    void appliesThePasswordPolicyToTheNewPassword() {
        User account = storedAccount();
        when(encoder.matches("current", "stored-hash")).thenReturn(true);

        assertThatThrownBy(() -> service.changePassword(7L, "current", "Short 1!"))
                .isInstanceOf(PasswordPolicyException.class);

        assertThat(account.getEncodedPassword()).isEqualTo("stored-hash");
        assertThat(account.getTokenVersion()).isZero();
        verifyNoInteractions(accountMailService);
    }

    @Test
    void acceptsOnlyTheCurrentVersionOfAnActiveAccount() {
        when(repository.existsByIdAndActiveTrueAndTokenVersion(7L, 3)).thenReturn(true);

        assertThat(service.isSessionCurrent(7L, 3)).isTrue();
        assertThat(service.isSessionCurrent(7L, 2)).isFalse();
    }

    @Test
    void loadsActivePublicUserByNormalizedUsernameOrThrowsNotFound() {
        User active = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        when(repository.findByUsernameIgnoreCaseAndActiveTrue("alice")).thenReturn(Optional.of(active));
        when(repository.findByUsernameIgnoreCaseAndActiveTrue("inactive")).thenReturn(Optional.empty());

        assertThat(service.getActivePublicUser("  ALICE  ")).isSameAs(active);
        assertThatThrownBy(() -> service.getActivePublicUser("inactive"))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");
        assertThatThrownBy(() -> service.getActivePublicUser("   "))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");
        assertThatThrownBy(() -> service.getActivePublicUser(null))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");
    }

    @Test
    void deactivatesAccountRevokesSessionsAndRequestsExecutionStop() {
        User account = storedAccount();
        AccountExecutionState stopping = new AccountExecutionState(7L, "RUNNING", "ACCOUNT_DEACTIVATED", 0, null,
                false);
        when(executionControl.stopActiveForAccount(7L)).thenReturn(Optional.of(stopping));

        UserService.AccountDeactivationResult result = service.deactivateAccount(7L);

        assertThat(result.user().isActive()).isFalse();
        assertThat(result.user().getTokenVersion()).isEqualTo(1);
        assertThat(result.activeExecution()).isEqualTo(stopping);
        verify(repository).saveAndFlush(account);
        verify(verificationCodeService).cancelAllPending(7L);
        verify(executionControl).stopActiveForAccount(7L);
    }

    @Test
    void rejectsDeactivatingSoleAdministratorWithoutModifyingAccountOrExecutions() {
        User admin = new User("admin", "stored-hash", "admin@example.com", "Admin", UserRole.ADMIN);
        admin.setId(1L);
        when(repository.findWithLockById(1L)).thenReturn(Optional.of(admin));

        assertThatThrownBy(() -> service.deactivateAccount(1L))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");

        assertThat(admin.isActive()).isTrue();
        assertThat(admin.getTokenVersion()).isZero();
        verify(repository, never()).saveAndFlush(any());
        verifyNoInteractions(executionControl);
    }

    @Test
    void reactivatesAccountWithoutLoweringTokenVersion() {
        User account = storedAccount();
        account.deactivate();
        assertThat(account.getTokenVersion()).isEqualTo(1);

        User reactivated = service.reactivateAccount(7L);

        assertThat(reactivated.isActive()).isTrue();
        assertThat(reactivated.getTokenVersion()).isEqualTo(1);
        verify(repository).saveAndFlush(account);
        verifyNoInteractions(executionControl);
    }

    @Test
    void rejectsCredentialChangesAndLockedActiveLookupForInactiveAccounts() {
        User account = storedAccount();
        account.deactivate();

        assertThatThrownBy(() -> service.changeEmail(7L, "new@example.com", "current"))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");
        assertThatThrownBy(() -> service.changePassword(7L, "current", "Another secure password 2027!"))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");
        assertThatThrownBy(() -> service.requireActiveLockedUser(7L))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");
        assertThat(account.getTokenVersion()).isEqualTo(1);
        verify(repository, never()).saveAndFlush(any());
        verifyNoInteractions(accountMailService);
    }

    @Test
    void allowsAdminProfileUpdateOnInactiveAccount() {
        User account = storedAccount();
        account.deactivate();

        User updated = service.updateProfile(7L, "Moderated Inactive", null, null);

        assertThat(updated.getDisplayName()).isEqualTo("Moderated Inactive");
        assertThat(updated.isActive()).isFalse();
        assertThat(updated.getTokenVersion()).isEqualTo(1);
    }

    @Test
    void locksActiveAccountByNormalizedEmailOrRejectsInactiveAndDeletingAccounts() {
        User active = new User("alice", "stored-hash", "alice@example.com", "Alice", UserRole.USER);
        active.setId(7L);
        when(repository.findWithLockByEmailIgnoreCase("alice@example.com")).thenReturn(Optional.of(active));

        assertThat(service.requireActiveLockedUser(" ALICE@EXAMPLE.COM ")).isSameAs(active);

        active.deactivate();
        assertThatThrownBy(() -> service.requireActiveLockedUser("alice@example.com"))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");

        when(repository.findWithLockByEmailIgnoreCase("gone@example.com")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.requireActiveLockedUser("gone@example.com"))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");
    }

    @Test
    void hidesAccountsPendingDeletionFromGetUserById() {
        User alice = new User("alice", "stored-hash", "alice@example.com", "Alice", UserRole.USER);
        alice.setId(7L);
        when(repository.findByIdAndDeletionRequestedAtIsNull(7L)).thenReturn(Optional.of(alice));
        when(repository.findByIdAndDeletionRequestedAtIsNull(8L)).thenReturn(Optional.empty());

        assertThat(service.getUserById(7L)).isSameAs(alice);
        assertThatThrownBy(() -> service.getUserById(8L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");
    }
}
