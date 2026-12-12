package es.codeurjc.infracture.identity.application;

import java.util.Optional;

public interface AccountExecutionControl {

    // Requests an administrative stop (or retries a stuck cleanup) for the user's unreleased execution, if any,
    // and wakes open event streams after commit so revoked sessions disconnect immediately.
    Optional<AccountExecutionState> stopActiveForDeactivation(Long userId);

    // Returns the single globally unreleased execution, if any, so admin views can report pending cleanup
    // on inactive accounts without exposing active accounts' executions.
    Optional<AccountExecutionState> activeExecution();
}
