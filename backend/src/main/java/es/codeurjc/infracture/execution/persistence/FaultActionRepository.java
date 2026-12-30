package es.codeurjc.infracture.execution.persistence;

import es.codeurjc.infracture.execution.domain.FaultAction;
import es.codeurjc.infracture.execution.domain.FaultStatus;
import es.codeurjc.infracture.execution.domain.FaultTargetKind;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FaultActionRepository extends JpaRepository<FaultAction, Long> {

    List<FaultAction> findByExecutionIdOrderByIdAsc(Long executionId);

    List<FaultAction> findByExecutionIdAndStatusInOrderByIdAsc(Long executionId, Collection<FaultStatus> statuses);

    Optional<FaultAction> findByIdAndExecutionId(Long id, Long executionId);

    boolean existsByExecutionIdAndStatusIn(Long executionId, Collection<FaultStatus> statuses);

    boolean existsByExecutionIdAndTargetKindAndTargetKeyAndStatusIn(
            Long executionId, FaultTargetKind targetKind, String targetKey, Collection<FaultStatus> statuses);
}
