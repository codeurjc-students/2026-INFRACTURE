package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.identity.persistence.UserRepository.FollowUserRow;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.InsufficientAuthenticationException;

class UserFollowServiceTests {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-29T12:00:00Z");

    private final UserRepository repository = mock(UserRepository.class);
    private final UserService userService = mock(UserService.class);
    private final Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private final UserFollowService service = new UserFollowService(repository, userService, clock);

    private User alice;
    private User bob;
    private User carol;

    @BeforeEach
    void setUp() {
        alice = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        alice.setId(1L);
        bob = new User("bob", "hash", "bob@example.com", "Bob", UserRole.USER);
        bob.setId(2L);
        carol = new User("carol", "hash", "carol@example.com", "Carol", UserRole.USER);
        carol.setId(3L);
        when(userService.requireActiveLockedUser(2L)).thenReturn(bob);
        when(userService.requireActiveLockedUser(1L)).thenReturn(alice);
        when(userService.getActivePublicUser("alice")).thenReturn(alice);
    }

    @Test
    void followsAnotherActiveUserAfterLockingActor() {
        when(repository.countActiveFollowers(1L)).thenReturn(3L);

        UserFollowState state = service.follow(2L, "alice");

        assertThat(state).isEqualTo(new UserFollowState(3L, true));
        InOrder order = inOrder(userService, repository);
        order.verify(userService).requireActiveLockedUser(2L);
        order.verify(userService).getActivePublicUser("alice");
        order.verify(repository).insertFollowIfAbsent(2L, 1L, FIXED_NOW);
        order.verify(repository).countActiveFollowers(1L);
    }

    @Test
    void rejectsSelfFollowWithConflictWithoutInserting() {
        assertThatThrownBy(() -> service.follow(1L, "alice"))
                .isInstanceOf(ConflictException.class)
                .hasMessage("You cannot follow yourself");
        verify(repository, never()).insertFollowIfAbsent(any(), any(), any());
    }

    @Test
    void rejectsFollowFromInactiveActorBeforeTouchingTarget() {
        when(userService.requireActiveLockedUser(9L))
                .thenThrow(new InsufficientAuthenticationException("Account is inactive"));

        assertThatThrownBy(() -> service.follow(9L, "alice"))
                .isInstanceOf(InsufficientAuthenticationException.class);
        verify(userService, never()).getActivePublicUser(any());
        verify(repository, never()).insertFollowIfAbsent(any(), any(), any());
    }

    @Test
    void translatesConcurrentTargetDeletionFkViolationIntoNotFound() {
        when(repository.insertFollowIfAbsent(2L, 1L, FIXED_NOW))
                .thenThrow(new DataIntegrityViolationException("fk_user_follows_followed violated"));

        assertThatThrownBy(() -> service.follow(2L, "alice"))
                .isInstanceOf(NotFoundException.class)
                .hasMessage("User not found");
    }

    @Test
    void unfollowsIdempotentlyAndNeverQueriesHasFollowForSelf() {
        when(repository.countActiveFollowers(1L)).thenReturn(2L);

        UserFollowState unfollowed = service.unfollow(2L, "alice");
        assertThat(unfollowed).isEqualTo(new UserFollowState(2L, false));
        verify(repository).deleteFollow(2L, 1L);

        UserFollowState ownState = service.getFollow(1L, "alice");
        assertThat(ownState).isEqualTo(new UserFollowState(2L, false));
        verify(repository, never()).hasFollow(1L, 1L);
    }

    @Test
    void deniesPrivateListsToOtherUsersAndVisitorsWhileAllowingOwner() {
        alice.setFollowListsPublic(false);

        assertThatThrownBy(() -> service.getFollowers("alice", 2L, PageRequest.of(0, 20)))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> service.getFollowing("alice", null, PageRequest.of(0, 20)))
                .isInstanceOf(AccessDeniedException.class);

        when(repository.findActiveFollowers(1L, PageRequest.of(0, 20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        Page<FollowProfile> ownerPage = service.getFollowers("alice", 1L, PageRequest.of(0, 20));
        assertThat(ownerPage.getContent()).isEmpty();
        verify(repository, never()).findFollowedIdsIn(any(), any());
    }

    @Test
    void exposesPublicListsWithViewerFollowingFlagsExcludingSelf() {
        alice.setFollowListsPublic(true);
        FollowUserRow bobRow = row(2L, "bob", "Bob", "avatars/2/a.png");
        FollowUserRow carolRow = row(3L, "carol", "Carol", null);
        PageRequest page = PageRequest.of(0, 20);
        when(repository.findActiveFollowers(1L, page))
                .thenReturn(new PageImpl<>(List.of(bobRow, carolRow), page, 2));
        when(repository.findFollowedIdsIn(2L, List.of(2L, 3L))).thenReturn(Set.of(3L));

        // Third viewer (Bob) is in the list himself and follows Carol only.
        Page<FollowProfile> forBob = service.getFollowers("alice", 2L, page);
        assertThat(forBob.getContent()).containsExactly(
                new FollowProfile("bob", "Bob", "avatars/2/a.png", false),
                new FollowProfile("carol", "Carol", null, true));

        // Visitor sees everyone with following=false and triggers no followed-id lookup.
        Page<FollowProfile> forVisitor = service.getFollowers("alice", null, page);
        assertThat(forVisitor.getContent()).containsExactly(
                new FollowProfile("bob", "Bob", "avatars/2/a.png", false),
                new FollowProfile("carol", "Carol", null, false));
    }

    private static FollowUserRow row(Long id, String username, String displayName, String avatarKey) {
        FollowUserRow row = mock(FollowUserRow.class);
        when(row.getId()).thenReturn(id);
        when(row.getUsername()).thenReturn(username);
        when(row.getDisplayName()).thenReturn(displayName);
        when(row.getAvatarKey()).thenReturn(avatarKey);
        return row;
    }
}
