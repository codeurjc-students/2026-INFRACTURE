package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.project.domain.Project;
import jakarta.persistence.LockModeType;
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

public interface ProjectRepository extends JpaRepository<Project, Long> {

    @EntityGraph(attributePaths = "owner")
    Page<Project> findAllByOwnerIdOrderByCreatedAtDescIdDesc(Long ownerId, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    Optional<Project> findByIdAndOwnerId(Long id, Long ownerId);

    // Project mutations lock only the projects row (no owner join, so PostgreSQL never locks users).
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Project> findWithLockByIdAndOwnerId(Long id, Long ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Project> findWithLockById(Long id);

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
              AND (:author = '' OR LOWER(p.owner.username) = :author)
            """)
    Page<Project> findAllPublicProjects(@Param("author") String author, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.visibility = PUBLIC
              AND p.owner.active = true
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
            """)
    Optional<Project> findPublicProjectById(@Param("id") Long id);
}
