package es.codeurjc.infracture.identity.api;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;
import org.mapstruct.Named;

import es.codeurjc.infracture.identity.application.AccountExecutionState;
import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.application.EmailChangeService.EmailChangeStatus;
import es.codeurjc.infracture.identity.application.EmailVerificationService.EmailVerificationStatus;
import es.codeurjc.infracture.identity.application.FollowCounts;
import es.codeurjc.infracture.identity.application.FollowProfile;
import es.codeurjc.infracture.identity.application.PendingAccountDeletion;
import es.codeurjc.infracture.identity.application.UserFollowState;
import es.codeurjc.infracture.identity.domain.User;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface UserMapper {

    @Mapping(target = "avatarUrl", source = "avatarKey", qualifiedByName = "avatarUrl")
    UserDTO toDTO(User user);

    EmailVerificationStatusDTO toEmailVerificationStatusDTO(EmailVerificationStatus status);

    EmailChangeStatusDTO toEmailChangeStatusDTO(EmailChangeStatus status);

    default AdminUserDTO toAdminDTO(User user, AccountExecutionState activeExecution) {
        String avatarUrl = avatarPath("/api/v1/admin/users/" + user.getId() + "/avatar", user.getAvatarKey());
        AdminActiveExecutionDTO pendingCleanup = (!user.isActive()
                && activeExecution != null
                && user.getId().equals(activeExecution.ownerId()))
                        ? new AdminActiveExecutionDTO(
                                activeExecution.phase(),
                                activeExecution.stopCause(),
                                activeExecution.cleanupFailures(),
                                activeExecution.cleanupError(),
                                activeExecution.cleanupRetryNeeded())
                        : null;
        return new AdminUserDTO(user.getId(), user.getUsername(), user.getDisplayName(), user.getEmail(),
                user.getRole(), user.isActive(), avatarUrl, user.getCreatedAt(), user.getUpdatedAt(), pendingCleanup);
    }

    default PendingAccountDeletionDTO toPendingDeletionDTO(PendingAccountDeletion pending) {
        AccountExecutionState execution = pending.activeExecution();
        AdminActiveExecutionDTO activeExecution = execution == null
                ? null
                : new AdminActiveExecutionDTO(
                        execution.phase(),
                        execution.stopCause(),
                        execution.cleanupFailures(),
                        execution.cleanupError(),
                        execution.cleanupRetryNeeded());
        return new PendingAccountDeletionDTO(
                pending.id(),
                pending.username(),
                pending.displayName(),
                pending.requestedAt(),
                pending.remainingProjects(),
                pending.error(),
                activeExecution);
    }

    default PublicProfileDTO toPublicProfileDTO(User user, FollowCounts counts) {
        String avatarUrl = avatarPath("/api/v1/public/users/" + user.getUsername() + "/avatar", user.getAvatarKey());
        return new PublicProfileDTO(
                user.getUsername(),
                user.getDisplayName(),
                user.getBio(),
                avatarUrl,
                user.getCreatedAt(),
                counts.followersCount(),
                counts.followingCount(),
                user.isFollowListsPublic());
    }

    UserFollowDTO toFollowDTO(UserFollowState state);

    default FollowProfileDTO toFollowProfileDTO(FollowProfile profile) {
        String avatarUrl = avatarPath("/api/v1/public/users/" + profile.username() + "/avatar", profile.avatarKey());
        return new FollowProfileDTO(profile.username(), profile.displayName(), avatarUrl, profile.following());
    }

    @Named("avatarUrl")
    default String avatarUrl(String avatarKey) {
        return avatarPath("/api/v1/users/me/avatar", avatarKey);
    }

    private String avatarPath(String base, String avatarKey) {
        return avatarKey == null ? null : base + "?v=" + AvatarService.version(avatarKey);
    }
}
