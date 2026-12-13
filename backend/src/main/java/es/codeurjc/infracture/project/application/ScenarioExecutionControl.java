package es.codeurjc.infracture.project.application;

import java.util.Collection;
import java.util.Optional;

// What the project module needs from the executions of its scenarios. The execution module implements it, so
// the project module does not depend on executions.
public interface ScenarioExecutionControl {

    // An execution holds the scenario, which stays read-only until its cleanup ends.
    boolean isReserved(Long scenarioId);

    // Stops the active execution if it belongs to one of these scenarios, or gives its failed cleanup a new
    // round of attempts.
    void requestStop(Collection<Long> scenarioIds);

    // Why the cleanup of the scenario's execution waits for its owner to try again, if it does.
    Optional<String> blockedCleanup(Long scenarioId);

    // Deletes the released executions of the scenario with all their evidence.
    void deleteHistory(Long scenarioId);
}
