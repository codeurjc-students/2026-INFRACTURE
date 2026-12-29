package es.codeurjc.infracture.identity.domain;

import es.codeurjc.infracture.shared.ConflictException;
import java.time.Instant;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.hibernate.validator.constraints.CodePointLength;

@Entity
@Table(name = "users")
public class User {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @NotBlank(message = "Username is required")
    @Size(min = 3, max = 20, message = "Username must contain between 3 and 20 characters")
    @Pattern(regexp = "[A-Za-z0-9_]+", message = "Username may contain only letters, digits and underscores")
    private String username;

    private String encodedPassword;

    @NotBlank(message = "Email is required")
    @Email(message = "Email must be a valid email address")
    @Size(max = 254, message = "Email must contain at most 254 characters")
    private String email;

    @NotBlank(message = "Display name is required")
    @CodePointLength(max = 30, message = "Display name must contain at most 30 characters")
    @Pattern(regexp = "[\\p{L}\\p{M} '’-]+", message = "Display name may contain only letters, spaces, hyphens and apostrophes")
    private String displayName;

    @CodePointLength(max = 160, message = "Bio must contain at most 160 characters")
    private String bio;

    @Enumerated(EnumType.STRING)
    private UserRole role;

    private boolean active;
    private String avatarKey;

    // Part of every session token: raising it ends the sessions issued before.
    @Column(name = "token_version", nullable = false)
    private int tokenVersion;

    @Column(name = "email_verified_at")
    private Instant emailVerifiedAt;

    @Column(name = "follow_lists_public", nullable = false)
    private boolean followListsPublic;

    @Column(name = "deletion_requested_at")
    private Instant deletionRequestedAt;

    @Column(name = "deletion_error")
    private String deletionError;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    public User() {
    }

    public User(String username, String encodedPassword, String email, String displayName, UserRole role) {
        this.username = username;
        this.encodedPassword = encodedPassword;
        this.email = email;
        this.displayName = displayName;
        this.role = role;
        this.active = true;
    }

    @PrePersist
    void initializeTimestamps() {
        Instant now = Instant.now();
        this.createdAt = now;
        this.updatedAt = now;
    }

    @PreUpdate
    void updateTimestamp() {
        this.updatedAt = Instant.now();
    }

    public void checkCanDeactivateOrDelete() {
        if (role == UserRole.ADMIN) {
            throw new ConflictException("The administrator cannot be deactivated or deleted");
        }
    }

    public void deactivate() {
        checkCanDeactivateOrDelete();
        if (active) {
            active = false;
            revokeSessions();
        }
    }

    public void reactivate() {
        active = true;
    }

    public void requestDeletion(Instant now) {
        deactivate();
        if (deletionRequestedAt == null) {
            deletionRequestedAt = now;
        }
        deletionError = null;
    }

    public Instant getDeletionRequestedAt() {
        return deletionRequestedAt;
    }

    public String getDeletionError() {
        return deletionError;
    }

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getUsername() {
        return username;
    }

    public void setUsername(String username) {
        this.username = username;
    }

    public String getEncodedPassword() {
        return encodedPassword;
    }

    public void setEncodedPassword(String encodedPassword) {
        this.encodedPassword = encodedPassword;
    }

    public String getEmail() {
        return email;
    }

    public String confirmEmailChange(String newEmail, Instant verifiedAt) {
        String previousEmail = this.email;
        this.email = newEmail;
        this.emailVerifiedAt = verifiedAt;
        revokeSessions();
        return previousEmail;
    }

    public String getDisplayName() {
        return displayName;
    }

    public void setDisplayName(String displayName) {
        this.displayName = displayName;
    }

    public String getBio() {
        return bio;
    }

    public void setBio(String bio) {
        this.bio = bio;
    }

    public UserRole getRole() {
        return role;
    }

    public void setRole(UserRole role) {
        this.role = role;
    }

    public boolean isActive() {
        return active;
    }

    public void setActive(boolean active) {
        this.active = active;
    }

    public String getAvatarKey() {
        return avatarKey;
    }

    public void setAvatarKey(String avatarKey) {
        this.avatarKey = avatarKey;
    }

    public int getTokenVersion() {
        return tokenVersion;
    }

    public void revokeSessions() {
        tokenVersion++;
    }

    public Instant getEmailVerifiedAt() {
        return emailVerifiedAt;
    }

    public boolean isEmailVerified() {
        return emailVerifiedAt != null;
    }

    public void markEmailVerified(Instant verifiedAt) {
        this.emailVerifiedAt = verifiedAt;
    }

    public boolean isFollowListsPublic() {
        return followListsPublic;
    }

    public void setFollowListsPublic(boolean followListsPublic) {
        this.followListsPublic = followListsPublic;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
