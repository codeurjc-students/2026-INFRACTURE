package es.codeurjc.infracture.identity.persistence;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import jakarta.persistence.LockModeType;

public interface UserRepository extends JpaRepository<User, Long> {

    boolean existsByRole(UserRole role);

    Optional<User> findByUsername(String username);

    Optional<User> findByUsernameIgnoreCaseAndActiveTrue(String username);

    Optional<User> findByEmail(String email);

    Optional<User> findByEmailIgnoreCase(String email);

    boolean existsByUsernameIgnoreCase(String username);

    boolean existsByEmailIgnoreCase(String email);

    boolean existsByIdAndActiveTrueAndTokenVersion(Long id, int tokenVersion);

    Optional<User> findByIdAndDeletionRequestedAtIsNull(Long id);

    // Account changes run one at a time, so none overwrites the version or the fields of another.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE u.id = :id AND u.deletionRequestedAt IS NULL")
    Optional<User> findWithLockById(@Param("id") Long id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE LOWER(u.email) = :email AND u.deletionRequestedAt IS NULL")
    Optional<User> findWithLockByEmailIgnoreCase(@Param("email") String email);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE u.id = :id")
    Optional<User> findForDeletion(@Param("id") Long id);

    List<User> findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc();

    @Transactional
    @Modifying
    @Query("UPDATE User u SET u.deletionError = :error WHERE u.id = :id")
    void recordDeletionError(@Param("id") Long id, @Param("error") String error);

    @Modifying
    @Query(value = "DELETE FROM users WHERE id = :id", nativeQuery = true)
    void deleteRow(@Param("id") Long id);

    @Query("select u.avatarKey from User u where u.avatarKey is not null")
    Set<String> findAvatarKeys();

    @Query("""
            SELECT u FROM User u
            WHERE u.deletionRequestedAt IS NULL
              AND (:role IS NULL OR u.role = :role)
              AND (:active IS NULL OR u.active = :active)
              AND (:pattern = '' OR LOWER(u.username) LIKE :pattern ESCAPE '\\'
                   OR LOWER(u.displayName) LIKE :pattern ESCAPE '\\'
                   OR LOWER(u.email) LIKE :pattern ESCAPE '\\')
            """)
    Page<User> searchAccounts(@Param("role") UserRole role, @Param("active") Boolean active,
            @Param("pattern") String pattern, Pageable pageable);

}
