package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.AccountProjectControl.OwnerDeletionSummary;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.DeletionWorkEvent;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

class AccountDeletionServiceTests {

    private static final Instant NOW = Instant.parse("2026-12-13T10:00:00Z");

    private final UserRepository users = mock(UserRepository.class);
    private final AccountProjectControl projects = mock(AccountProjectControl.class);
    private final AccountExecutionControl executions = mock(AccountExecutionControl.class);
    private final VerificationCodeService verificationCodeService = mock(VerificationCodeService.class);
    private final PasswordEncoder passwordEncoder = mock(PasswordEncoder.class);
    private final ObjectStorage storage = mock(ObjectStorage.class);
    private final ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
    private final AccountDeletionService service = new AccountDeletionService(
            users, projects, executions, verificationCodeService, passwordEncoder, storage, eventPublisher,
            Clock.fixed(NOW, ZoneOffset.UTC), mock(PlatformTransactionManager.class));

    @Test
    void rejectsUnknownAccountAndSoleAdministratorBeforeTouchingProjectsOrExecutions() {
        when(users.findForDeletion(999L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.requestAccountDeletion(999L))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");

        User admin = user(1L, "admin", UserRole.ADMIN, "avatars/1/a.png");
        when(users.findForDeletion(1L)).thenReturn(Optional.of(admin));
        assertThatThrownBy(() -> service.requestAccountDeletion(1L))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");
        assertThat(admin.isActive()).isTrue();
        assertThat(admin.getDeletionRequestedAt()).isNull();
        verifyNoInteractions(projects, executions, storage);
    }

    @Test
    void requestsAccountDeletionInGlobalLockOrderAndIsIdempotentOnRepeat() {
        User alice = user(7L, "alice", UserRole.USER, "avatars/7/current.png");
        when(users.findForDeletion(7L)).thenReturn(Optional.of(alice));

        service.requestAccountDeletion(7L);
        ReflectionTestUtils.setField(alice, "deletionError", AccountDeletionService.INCOMPLETE);
        service.requestAccountDeletion(7L);

        assertThat(alice.isActive()).isFalse();
        assertThat(alice.getTokenVersion()).isEqualTo(1);
        assertThat(alice.getDeletionRequestedAt()).isEqualTo(NOW);
        assertThat(alice.getDeletionError()).isNull();
        InOrder order = inOrder(users, verificationCodeService, projects, executions);
        order.verify(users).findForDeletion(7L);
        order.verify(verificationCodeService).cancelAllPending(7L);
        order.verify(projects).requestDeletionForOwner(7L, NOW);
        order.verify(executions).stopActiveForAccount(7L);
    }

    @Test
    void validatesCurrentPasswordProtectsAdminAndTriggersPipelineOnSelfDeletion() {
        User admin = user(1L, "admin", UserRole.ADMIN, null);
        when(users.findWithLockById(1L)).thenReturn(Optional.of(admin));
        assertThatThrownBy(() -> service.requestOwnAccountDeletion(1L, "anything"))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");

        User alice = user(7L, "alice", UserRole.USER, "avatars/7/a.png");
        when(users.findWithLockById(7L)).thenReturn(Optional.of(alice));
        when(passwordEncoder.matches("wrong", "hash")).thenReturn(false);
        assertThatThrownBy(() -> service.requestOwnAccountDeletion(7L, "wrong"))
                .isInstanceOf(InvalidDataException.class)
                .hasMessage("Current password is incorrect");
        assertThat(alice.isActive()).isTrue();
        verifyNoInteractions(projects, executions);

        when(passwordEncoder.matches("un bosque con caf\u00e9", "hash")).thenReturn(true);
        service.requestOwnAccountDeletion(7L, "un bosque con cafe\u0301");
        assertThat(alice.isActive()).isFalse();
        assertThat(alice.getDeletionRequestedAt()).isEqualTo(NOW);
        verify(projects).requestDeletionForOwner(7L, NOW);
        verify(executions).stopActiveForAccount(7L);

        when(users.findWithLockById(8L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.requestOwnAccountDeletion(8L, "secret"))
                .isInstanceOf(InsufficientAuthenticationException.class)
                .hasMessage("Account is inactive");
    }

    @Test
    void reportsPendingDeletionsWithErrorPriorityAndOwnerScopedActiveExecution() {
        User alice = pendingUser(7L, "alice", "avatars/7/a.png", "user fallback");
        User bob = pendingUser(8L, "bob", null, "user error");
        User carol = pendingUser(9L, "carol", null, "avatar storage error");
        when(users.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc())
                .thenReturn(List.of(alice, bob, carol));
        when(projects.pendingDeletionSummaries(List.of(7L, 8L, 9L))).thenReturn(Map.of(
                7L, new OwnerDeletionSummary(2L, "project error"),
                8L, new OwnerDeletionSummary(1L, "scenario cover error")));
        AccountExecutionState aliceBlocked = new AccountExecutionState(7L, "STOPPING", "ACCOUNT_DEACTIVATED", 3,
                "volume in use", true);
        when(executions.activeExecution()).thenReturn(Optional.of(aliceBlocked));

        List<PendingAccountDeletion> pending = service.getPendingDeletions();

        assertThat(pending).containsExactly(
                new PendingAccountDeletion(7L, "alice", "Alice", NOW, 2L, "volume in use", aliceBlocked),
                new PendingAccountDeletion(8L, "bob", "Bob", NOW, 1L, "scenario cover error", null),
                new PendingAccountDeletion(9L, "carol", "Carol", NOW, 0L, "avatar storage error", null));
    }

    @Test
    void waitsWhileProjectsRemainThenSweepsUserAvatarPrefixBeforeDeletingRow() {
        User waiting = pendingUser(1L, "alice", "avatars/1/a.png", null);
        User ready = pendingUser(2L, "bob", "avatars/2/current.png", null);
        when(users.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc())
                .thenReturn(List.of(waiting, ready));
        when(projects.pendingDeletionSummaries(List.of(1L, 2L)))
                .thenReturn(Map.of(1L, new OwnerDeletionSummary(1L, null)));
        when(storage.keys("avatars/2/")).thenReturn(List.of("avatars/2/orphan.png", "avatars/2/current.png"));

        service.completePending();

        verify(users, never()).deleteRow(1L);
        verify(storage, never()).keys("avatars/1/");
        InOrder order = inOrder(storage, users);
        order.verify(storage).keys("avatars/2/");
        order.verify(storage).delete("avatars/2/orphan.png");
        order.verify(storage).delete("avatars/2/current.png");
        order.verify(users).deleteRow(2L);
    }

    @Test
    void retriesStorageAndDatabaseFailuresWithoutBlockingOtherAccounts() {
        User storageFails = pendingUser(1L, "alice", "avatars/1/a.png", null);
        User dbFails = pendingUser(2L, "bob", null, null);
        User succeeds = pendingUser(3L, "carol", null, null);
        when(users.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc())
                .thenReturn(List.of(storageFails, dbFails, succeeds));
        when(projects.pendingDeletionSummaries(List.of(1L, 2L, 3L))).thenReturn(Map.of());
        when(storage.keys("avatars/1/")).thenReturn(List.of("avatars/1/a.png"));
        when(storage.keys("avatars/2/")).thenReturn(List.of());
        when(storage.keys("avatars/3/")).thenReturn(List.of());
        doThrow(new StorageUnavailableException(new RuntimeException("down"))).doNothing()
                .when(storage).delete("avatars/1/a.png");
        doThrow(new QueryTimeoutException("slow")).doNothing().when(users).deleteRow(2L);

        assertThat(service.completePending()).isTrue();

        verify(users).recordDeletionError(1L, AccountDeletionService.INCOMPLETE);
        verify(users).recordDeletionError(2L, AccountDeletionService.INCOMPLETE);
        verify(users, never()).deleteRow(1L);
        verify(users).deleteRow(3L);

        assertThat(service.completePending()).isFalse();

        verify(users).deleteRow(1L);
        verify(users, times(2)).deleteRow(2L);
        verify(storage, times(2)).delete("avatars/1/a.png");
    }

    @Test
    void publishesDeletionWorkOnAccountDeletionAndReturnsFalseWhenIdleOrWaitingOnProjects() {
        User alice = user(7L, "alice", UserRole.USER, null);
        when(users.findForDeletion(7L)).thenReturn(Optional.of(alice));

        service.requestAccountDeletion(7L);

        verify(eventPublisher).publishEvent(new DeletionWorkEvent());

        when(users.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc()).thenReturn(List.of());
        assertThat(service.completePending()).isFalse();

        User waiting = pendingUser(7L, "alice", null, null);
        when(users.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc())
                .thenReturn(List.of(waiting));
        when(projects.pendingDeletionSummaries(List.of(7L)))
                .thenReturn(Map.of(7L, new OwnerDeletionSummary(1L, "volume in use")));
        assertThat(service.completePending()).isFalse();
    }

    private User user(Long id, String username, UserRole role, String avatarKey) {
        String displayName = Character.toUpperCase(username.charAt(0)) + username.substring(1);
        User user = new User(username, "hash", username + "@example.com", displayName, role);
        user.setId(id);
        user.setAvatarKey(avatarKey);
        return user;
    }

    private User pendingUser(Long id, String username, String avatarKey, String error) {
        User user = user(id, username, UserRole.USER, avatarKey);
        user.requestDeletion(NOW);
        ReflectionTestUtils.setField(user, "deletionError", error);
        return user;
    }
}
