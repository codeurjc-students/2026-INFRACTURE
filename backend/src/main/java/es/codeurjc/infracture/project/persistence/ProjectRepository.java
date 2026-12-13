package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

// The owner and public queries hide a project being deleted. The lookups by id alone do not: they are for
// internal use.
public interface ProjectRepository extends JpaRepository<Project, Long> {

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

    // Project mutations lock only the projects row (no owner join, so PostgreSQL never locks users).
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL")
    Optional<Project> findWithLockByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Project> findWithLockById(Long id);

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

    @Query("SELECT p.coverImageKey FROM Project p WHERE p.coverImageKey IS NOT NULL")
    Set<String> findCoverImageKeys();

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.visibility = PUBLIC
              AND p.owner.active = true
              AND p.deletionRequestedAt IS NULL
              AND (:author = '' OR LOWER(p.owner.username) = :author)
            """)
    Page<Project> findAllPublicProjects(@Param("author") String author, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.visibility = PUBLIC
              AND p.owner.active = true
              AND p.deletionRequestedAt IS NULL
              AND (:author = '' OR LOWER(p.owner.username) = :author)
              AND (LOWER(p.name) LIKE :pattern ESCAPE '\\'
                   OR LOWER(COALESCE(p.description, '')) LIKE :pattern ESCAPE '\\')
            """)
    Page<Project> searchPublicProjects(@Param("author") String author, @Param("pattern") String pattern,
            Pageable pageable);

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
