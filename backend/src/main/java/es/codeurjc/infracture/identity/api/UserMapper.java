package es.codeurjc.infracture.identity.api;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;
import org.mapstruct.Named;

import es.codeurjc.infracture.identity.application.AvatarService;
import es.codeurjc.infracture.identity.domain.User;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface UserMapper {

    @Mapping(target = "avatarUrl", source = "avatarKey", qualifiedByName = "avatarUrl")
    UserDTO toDTO(User user);

    default UserDTO toAdminDTO(User user) {
        String avatarUrl = avatarPath("/api/v1/admin/users/" + user.getId() + "/avatar", user.getAvatarKey());
        return new UserDTO(user.getId(), user.getUsername(), user.getDisplayName(), user.getEmail(),
                user.getRole(), user.isActive(), avatarUrl, user.getCreatedAt(), user.getUpdatedAt());
    }

    default PublicProfileDTO toPublicProfileDTO(User user) {
        String avatarUrl = avatarPath("/api/v1/public/users/" + user.getUsername() + "/avatar", user.getAvatarKey());
        return new PublicProfileDTO(user.getUsername(), user.getDisplayName(), avatarUrl);
    }

    @Named("avatarUrl")
    default String avatarUrl(String avatarKey) {
        return avatarPath("/api/v1/users/me/avatar", avatarKey);
    }

    private String avatarPath(String base, String avatarKey) {
        return avatarKey == null ? null : base + "?v=" + AvatarService.version(avatarKey);
    }
}
