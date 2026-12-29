package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.identity.persistence.UserRepository.FollowUserRow;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.NotFoundException;
import java.time.Clock;
import java.util.List;
import java.util.Set;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class UserFollowService {

    private final UserRepository userRepository;
    private final UserService userService;
    private final Clock clock;

    public UserFollowService(UserRepository userRepository, UserService userService, Clock clock) {
        this.userRepository = userRepository;
        this.userService = userService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public FollowCounts getCounts(Long userId) {
        return new FollowCounts(
                userRepository.countActiveFollowers(userId),
                userRepository.countActiveFollowing(userId));
    }

    @Transactional(readOnly = true)
    public UserFollowState getFollow(Long actorId, String targetUsername) {
        User target = userService.getActivePublicUser(targetUsername);
        boolean following = !target.getId().equals(actorId)
                && userRepository.hasFollow(actorId, target.getId());
        return new UserFollowState(userRepository.countActiveFollowers(target.getId()), following);
    }

    @Transactional
    public UserFollowState follow(Long actorId, String targetUsername) {
        userService.requireActiveLockedUser(actorId);
        User target = userService.getActivePublicUser(targetUsername);
        if (target.getId().equals(actorId)) {
            throw new ConflictException("You cannot follow yourself");
        }
        try {
            userRepository.insertFollowIfAbsent(actorId, target.getId(), clock.instant());
        } catch (DataIntegrityViolationException exception) {
            String cause = exception.getMostSpecificCause().getMessage();
            if (cause != null && cause.contains("fk_user_follows_followed")) {
                throw new NotFoundException("User not found");
            }
            throw exception;
        }
        return new UserFollowState(userRepository.countActiveFollowers(target.getId()), true);
    }

    @Transactional
    public UserFollowState unfollow(Long actorId, String targetUsername) {
        User target = userService.getActivePublicUser(targetUsername);
        userRepository.deleteFollow(actorId, target.getId());
        return new UserFollowState(userRepository.countActiveFollowers(target.getId()), false);
    }

    @Transactional(readOnly = true)
    public Page<FollowProfile> getFollowers(String username, Long viewerId, Pageable pageable) {
        User target = requireReadableListTarget(username, viewerId);
        Pageable unsorted = PageRequest.of(pageable.getPageNumber(), pageable.getPageSize());
        return mapRows(userRepository.findActiveFollowers(target.getId(), unsorted), viewerId, unsorted);
    }

    @Transactional(readOnly = true)
    public Page<FollowProfile> getFollowing(String username, Long viewerId, Pageable pageable) {
        User target = requireReadableListTarget(username, viewerId);
        Pageable unsorted = PageRequest.of(pageable.getPageNumber(), pageable.getPageSize());
        return mapRows(userRepository.findActiveFollowing(target.getId(), unsorted), viewerId, unsorted);
    }

    private User requireReadableListTarget(String username, Long viewerId) {
        User target = userService.getActivePublicUser(username);
        boolean isOwner = viewerId != null && viewerId.equals(target.getId());
        if (!isOwner && !target.isFollowListsPublic()) {
            throw new AccessDeniedException("Follow lists are private");
        }
        return target;
    }

    private Page<FollowProfile> mapRows(Page<FollowUserRow> rows, Long viewerId, Pageable pageable) {
        Set<Long> followedIds = (viewerId == null || rows.isEmpty())
                ? Set.of()
                : userRepository.findFollowedIdsIn(viewerId, rows.map(FollowUserRow::getId).getContent());
        List<FollowProfile> content = rows.stream()
                .map(row -> new FollowProfile(
                        row.getUsername(),
                        row.getDisplayName(),
                        row.getAvatarKey(),
                        viewerId != null && !viewerId.equals(row.getId()) && followedIds.contains(row.getId())))
                .toList();
        return new PageImpl<>(content, pageable, rows.getTotalElements());
    }
}
