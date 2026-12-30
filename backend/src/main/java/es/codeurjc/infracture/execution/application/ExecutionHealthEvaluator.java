package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.catalog.application.LoadBalancerDefinition;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutedWorkload;
import es.codeurjc.infracture.execution.domain.Execution;
import es.codeurjc.infracture.project.domain.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

// Pure health-and-recovery decision for a running execution. Separated from Docker calls so every
// fault and recovery rule can be verified deterministically with a controlled clock.
@Component
class ExecutionHealthEvaluator {

    enum Action {
        NONE,
        CLOSE_RECOVERY_WINDOW,
        FAIL
    }

    record Evaluation(Action action, String failureReason) {

        static final Evaluation NONE = new Evaluation(Action.NONE, null);
        static final Evaluation CLOSE_RECOVERY_WINDOW = new Evaluation(Action.CLOSE_RECOVERY_WINDOW, null);

        static Evaluation fail(String reason) {
            return new Evaluation(Action.FAIL, reason);
        }

        boolean isFail() {
            return action == Action.FAIL;
        }
    }

    Evaluation evaluate(Execution execution, List<Connection> connections, Map<UUID, ComponentStatus> byNode,
            boolean hasAppliedFault, Instant observedAt, Duration recoveryWindow) {
        if (hasAppliedFault) {
            return Evaluation.NONE;
        }
        if (execution.getRecoveryDeadlineAt() != null) {
            ExecutedComponent unrecovered = firstUnrecovered(execution, connections, byNode);
            if (unrecovered == null) {
                return Evaluation.CLOSE_RECOVERY_WINDOW;
            }
            if (execution.isRecoveryExpired(observedAt)) {
                return Evaluation.fail(
                        "%s did not recover within %d seconds".formatted(unrecovered.getName(),
                                recoveryWindow.toSeconds()));
            }
            return Evaluation.NONE;
        }
        for (ExecutedComponent component : execution.getComponents()) {
            ComponentStatus status = byNode.getOrDefault(component.getKey(), ComponentStatus.EXITED);
            if (status != ComponentStatus.UNHEALTHY && status != ComponentStatus.EXITED) {
                continue;
            }
            if (isToleratedBackendFailure(component.getKey(), execution, connections, byNode)) {
                continue;
            }
            String reason = status == ComponentStatus.UNHEALTHY
                    ? component.getName() + " is unhealthy"
                    : component.getName() + " stopped";
            return Evaluation.fail(reason);
        }
        return Evaluation.NONE;
    }

    // During a recovery window only HEALTHY (or a tolerated redundant Load Balancer backend) counts as
    // recovered. Prefer naming an EXITED/UNHEALTHY component over a STARTING one when the window expires.
    private static ExecutedComponent firstUnrecovered(Execution execution, List<Connection> connections,
            Map<UUID, ComponentStatus> byNode) {
        ExecutedComponent startingFallback = null;
        for (ExecutedComponent component : execution.getComponents()) {
            ComponentStatus status = byNode.getOrDefault(component.getKey(), ComponentStatus.EXITED);
            if (status == ComponentStatus.HEALTHY) {
                continue;
            }
            if ((status == ComponentStatus.UNHEALTHY || status == ComponentStatus.EXITED)
                    && isToleratedBackendFailure(component.getKey(), execution, connections, byNode)) {
                continue;
            }
            if (status == ComponentStatus.EXITED || status == ComponentStatus.UNHEALTHY) {
                return component;
            }
            if (startingFallback == null) {
                startingFallback = component;
            }
        }
        return startingFallback;
    }

    // A stopped or unhealthy backend behind a Load Balancer does not fail the execution as long as nothing
    // else directly depends on it (neither the workload nor any non-balancer node) and every Load Balancer
    // targeting it is itself up with at least one other healthy backend.
    private static boolean isToleratedBackendFailure(UUID key, Execution execution, List<Connection> connections,
            Map<UUID, ComponentStatus> statuses) {
        if (connections.isEmpty()) {
            return false;
        }
        ExecutedWorkload workload = execution.getWorkload();
        if (workload != null && key.equals(workload.getTargetKey())) {
            return false;
        }
        Map<UUID, ComponentType> types = new HashMap<>();
        for (ExecutedComponent component : execution.getComponents()) {
            types.put(component.getKey(), component.getType());
        }
        Set<UUID> balancers = new HashSet<>();
        for (Connection connection : connections) {
            if (!key.equals(connection.targetKey())) {
                continue;
            }
            if (types.get(connection.sourceKey()) != ComponentType.LOAD_BALANCER
                    || !LoadBalancerDefinition.BACKENDS_PORT.equals(connection.port())) {
                return false;
            }
            balancers.add(connection.sourceKey());
        }
        if (balancers.isEmpty()) {
            return false;
        }
        for (UUID balancer : balancers) {
            ComponentStatus balancerStatus = statuses.get(balancer);
            if (balancerStatus == ComponentStatus.UNHEALTHY || balancerStatus == ComponentStatus.EXITED) {
                return false;
            }
            boolean hasHealthyPeer = connections.stream()
                    .filter(connection -> balancer.equals(connection.sourceKey())
                            && LoadBalancerDefinition.BACKENDS_PORT.equals(connection.port()))
                    .map(Connection::targetKey)
                    .anyMatch(peer -> !peer.equals(key) && statuses.get(peer) == ComponentStatus.HEALTHY);
            if (!hasHealthyPeer) {
                return false;
            }
        }
        return true;
    }
}
