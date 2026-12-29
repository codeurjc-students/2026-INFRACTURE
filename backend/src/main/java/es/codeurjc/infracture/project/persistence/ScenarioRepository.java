package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Scenario;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

// The queries by project hide a scenario being deleted. The inherited ones do not.
public interface ScenarioRepository extends JpaRepository<Scenario, Long> {

    @Query("""
            SELECT s FROM Scenario s
            WHERE s.project.id = :projectId AND s.deletionRequestedAt IS NULL
            ORDER BY s.createdAt DESC, s.id DESC
            """)
    Page<Scenario> findAllByProjectIdOrderByCreatedAtDescIdDesc(@Param("projectId") Long projectId,
            Pageable pageable);

    @Query("SELECT s FROM Scenario s WHERE s.id = :id AND s.project.id = :projectId AND s.deletionRequestedAt IS NULL")
    Optional<Scenario> findByIdAndProjectId(@Param("id") Long id, @Param("projectId") Long projectId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM Scenario s WHERE s.id = :id AND s.project.id = :projectId AND s.deletionRequestedAt IS NULL")
    Optional<Scenario> findForUpdateByIdAndProjectId(@Param("id") Long id, @Param("projectId") Long projectId);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("SELECT s FROM Scenario s WHERE s.id = :id AND s.project.id = :projectId AND s.deletionRequestedAt IS NULL")
    Optional<Scenario> findWithShareLockByIdAndProjectId(@Param("id") Long id, @Param("projectId") Long projectId);

    Optional<Scenario> findFirstByProjectIdAndDeletionRequestedAtIsNullOrderByCreatedAtAscIdAsc(Long projectId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM Scenario s WHERE s.id = :id AND s.project.id = :projectId")
    Optional<Scenario> findForDeletion(@Param("id") Long id, @Param("projectId") Long projectId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM Scenario s WHERE s.project.id = :projectId ORDER BY s.id")
    List<Scenario> findAllForDeletion(@Param("projectId") Long projectId);

    List<Scenario> findAllByDeletionRequestedAtIsNotNullOrderById();

    @Query("""
            SELECT new es.codeurjc.infracture.project.domain.PendingDeletion(s.id, s.name, s.deletionError)
            FROM Scenario s
            WHERE s.project.id = :projectId AND s.deletionRequestedAt IS NOT NULL
            ORDER BY s.deletionRequestedAt, s.id
            """)
    List<PendingDeletion> findPendingDeletions(@Param("projectId") Long projectId);

    @Transactional
    @Modifying
    @Query("UPDATE Scenario s SET s.deletionError = :error WHERE s.id = :id")
    void recordDeletionError(@Param("id") Long id, @Param("error") String error);

    // The graph goes with the row through the cascades of its tables.
    @Modifying
    @Query(value = "DELETE FROM scenarios WHERE id = :id", nativeQuery = true)
    void deleteRow(@Param("id") Long id);
}
