package es.codeurjc.infracture.execution.persistence;

import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.execution.domain.Outcome;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ExecutionRepository extends JpaRepository<Execution, Long> {

    Optional<Execution> findByReleasedAtIsNull();

    // Stop and the reconciler both change the active execution. The row lock makes one wait for the
    // other, so neither overwrites the cause or phase the other just wrote.
    // The reconciler reads the nodes after the transaction ends, so they come with the row.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @EntityGraph(attributePaths = "components")
    Optional<Execution> findForUpdateByReleasedAtIsNull();

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Execution> findForUpdateById(Long id);

    boolean existsByScenarioIdAndReleasedAtIsNull(Long scenarioId);

    Optional<Execution> findByScenarioIdAndReleasedAtIsNull(Long scenarioId);

    // Events, samples and the frozen graph go with the rows through the cascades of their tables.
    @Modifying
    @Query(value = "DELETE FROM executions WHERE scenario_id = :scenarioId AND released_at IS NOT NULL", nativeQuery = true)
    void deleteReleasedByScenarioId(@Param("scenarioId") Long scenarioId);

    // A plain read, without the lock: a start asks it while it waits, and Stop must not wait for it.
    boolean existsByIdAndStopCauseIsNotNull(Long id);

    Optional<Execution> findFirstByScenarioIdOrderByCreatedAtDescIdDesc(Long scenarioId);

    @EntityGraph(attributePaths = { "scenario", "scenario.project" })
    @Query("""
            SELECT e FROM Execution e
            WHERE e.scenario.project.owner.id = :ownerId
              AND e.scenario.deletionRequestedAt IS NULL
              AND (:scenarioId IS NULL OR e.scenario.id = :scenarioId)
              AND (:activeOnly = false OR e.releasedAt IS NULL)
              AND (:outcome IS NULL OR e.outcome = :outcome)
              AND e.createdAt >= :from
              AND e.createdAt < :to
            """)
    Page<Execution> searchOwnHistory(
            @Param("ownerId") Long ownerId,
            @Param("scenarioId") Long scenarioId,
            @Param("activeOnly") boolean activeOnly,
            @Param("outcome") Outcome outcome,
            @Param("from") Instant from,
            @Param("to") Instant to,
            Pageable pageable);
}
