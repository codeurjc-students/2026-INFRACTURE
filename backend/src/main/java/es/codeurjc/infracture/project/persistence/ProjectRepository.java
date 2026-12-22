package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

// The owner, public and admin queries hide a project being deleted. Internal lookups by id alone (such as
// findWithLockById, findOwnerIdById and findForDeletion) do not.
public interface ProjectRepository extends JpaRepository<Project, Long>, JpaSpecificationExecutor<Project> {

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL
            ORDER BY p.createdAt DESC, p.id DESC
            """)
    Page<Project> findAllByOwnerIdOrderByCreatedAtDescIdDesc(@Param("ownerId") Long ownerId, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL")
    Optional<Project> findByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.owner.id = :ownerId AND p.pinnedPosition IS NOT NULL
                AND p.visibility = es.codeurjc.infracture.project.domain.ProjectVisibility.PUBLIC
                AND p.deletionRequestedAt IS NULL
            ORDER BY p.pinnedPosition
            """)
    List<Project> findPinned(@Param("ownerId") Long ownerId);

    @Query("""
            SELECT COUNT(p) FROM Project p
            WHERE p.id IN :ids AND p.owner.id = :ownerId
                AND p.visibility = es.codeurjc.infracture.project.domain.ProjectVisibility.PUBLIC
                AND p.deletionRequestedAt IS NULL
            """)
    long countOwnPublic(@Param("ids") Collection<Long> ids, @Param("ownerId") Long ownerId);

    // It also frees the place of a project that is being deleted. Pinning is not a change of the project, so
    // these three leave its updated_at alone.
    @Modifying
    @Query("UPDATE Project p SET p.pinnedPosition = NULL WHERE p.owner.id = :ownerId AND p.pinnedPosition IS NOT NULL")
    void unpinAll(@Param("ownerId") Long ownerId);

    @Modifying
    @Query("UPDATE Project p SET p.pinnedPosition = NULL WHERE p.id = :id")
    void unpin(@Param("id") Long id);

    @Modifying
    @Query("UPDATE Project p SET p.pinnedPosition = :position WHERE p.id = :id")
    void pin(@Param("id") Long id, @Param("position") int position);

    // Project mutations lock only the projects row (no owner join, so PostgreSQL never locks users).
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL")
    Optional<Project> findWithLockByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Project> findWithLockById(Long id);

    // Scalar lookup so callers can acquire users -> projects lock order without loading a stale Project entity.
    @Query("SELECT p.owner.id FROM Project p WHERE p.id = :id")
    Optional<Long> findOwnerIdById(@Param("id") Long id);

    // Locks only the projects row (no owner join, so PostgreSQL never locks users) and hides deleting projects.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.deletionRequestedAt IS NULL")
    Optional<Project> findWithLockByIdAndDeletionRequestedAtIsNull(@Param("id") Long id);

    @EntityGraph(attributePaths = "owner")
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.deletionRequestedAt IS NULL")
    Optional<Project> findAdminProjectById(@Param("id") Long id);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.deletionRequestedAt IS NULL
              AND (:visibility IS NULL OR p.visibility = :visibility)
              AND (:pattern = ''
                   OR LOWER(p.name) LIKE :pattern ESCAPE '\\'
                   OR LOWER(COALESCE(p.description, '')) LIKE :pattern ESCAPE '\\'
                   OR LOWER(p.owner.username) LIKE :pattern ESCAPE '\\'
                   OR LOWER(p.owner.displayName) LIKE :pattern ESCAPE '\\')
            """)
    Page<Project> searchAdminProjects(@Param("visibility") ProjectVisibility visibility,
            @Param("pattern") String pattern, Pageable pageable);

    @Query("""
            SELECT new es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion(
                p.id, p.name, p.owner.username,
                (SELECT MIN(s.deletionError) FROM Scenario s WHERE s.project = p))
            FROM Project p
            WHERE p.deletionRequestedAt IS NOT NULL
              AND p.owner.deletionRequestedAt IS NULL
            ORDER BY p.deletionRequestedAt, p.id
            """)
    List<AdminPendingProjectDeletion> findAdminPendingDeletions();

    interface OwnerDeletionRow {
        Long getOwnerId();

        long getRemainingProjects();

        String getError();
    }

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId")
    Optional<Project> findForDeletion(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.owner.id = :ownerId ORDER BY p.id")
    List<Project> findAllForDeletionByOwnerId(@Param("ownerId") Long ownerId);

    @Query("""
            SELECT p.owner.id AS ownerId,
                   COUNT(DISTINCT p.id) AS remainingProjects,
                   MIN(s.deletionError) AS error
            FROM Project p
            LEFT JOIN Scenario s ON s.project = p
            WHERE p.owner.id IN :ownerIds
            GROUP BY p.owner.id
            """)
    List<OwnerDeletionRow> findOwnerDeletionSummaries(@Param("ownerIds") Collection<Long> ownerIds);

    @Query("""
            SELECT new es.codeurjc.infracture.project.domain.PendingDeletion(p.id, p.name,
                (SELECT MIN(s.deletionError) FROM Scenario s WHERE s.project = p))
            FROM Project p
            WHERE p.owner.id = :ownerId AND p.deletionRequestedAt IS NOT NULL
            ORDER BY p.deletionRequestedAt, p.id
            """)
    List<PendingDeletion> findPendingDeletions(@Param("ownerId") Long ownerId);

    @Transactional
    @Modifying
    @Query(value = """
            DELETE FROM projects
            WHERE id IN (
                SELECT p.id FROM projects p
                WHERE p.deletion_requested_at IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM scenarios s WHERE s.project_id = p.id)
                ORDER BY p.id
                FOR UPDATE
            )
            """, nativeQuery = true)
    void deletePendingWithoutScenarios();

    @Modifying
    @Query("""
            UPDATE Project p
            SET p.coverScenarioId = :scenarioId
            WHERE p.id = :projectId
              AND p.coverScenarioId IS NULL
            """)
    int selectCoverScenarioIfMissing(@Param("projectId") Long projectId, @Param("scenarioId") Long scenarioId);

    @Query("""
            SELECT p FROM Project p
            WHERE p.id IN :ids
              AND p.coverScenarioId IS NOT NULL
              AND p.coverImageKey IS NULL
              AND p.deletionRequestedAt IS NULL
            """)
    List<Project> findAllMissingCoverImage(@Param("ids") Collection<Long> ids);

    @Query("""
            SELECT p FROM Project p
            WHERE p.coverScenarioId IS NOT NULL
              AND p.coverImageKey IS NOT NULL
              AND p.coverImageKey NOT LIKE :pattern
              AND p.deletionRequestedAt IS NULL
            """)
    List<Project> findAllWithCoverImageNotLike(@Param("pattern") String pattern);

    @Query("SELECT p.coverImageKey FROM Project p WHERE p.coverImageKey IS NOT NULL")
    Set<String> findCoverImageKeys();

    @Override
    @EntityGraph(attributePaths = "owner")
    Page<Project> findAll(Specification<Project> specification, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.id = :id
              AND p.visibility = PUBLIC
              AND p.owner.active = true
              AND p.deletionRequestedAt IS NULL
            """)
    Optional<Project> findPublicProjectById(@Param("id") Long id);
}
