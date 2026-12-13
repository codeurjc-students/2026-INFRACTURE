package es.codeurjc.infracture.identity.application;

import java.time.Instant;
import java.util.Collection;
import java.util.Map;

// What the identity module needs from the projects of an account being deleted. The project module
// implements it, so identity does not depend on projects.
public interface AccountProjectControl {

    record OwnerDeletionSummary(long remainingProjects, String error) {
    }

    // Marks every project and scenario of the owner for deletion and retires their covers inside the
    // caller's transaction (which already holds the user row lock).
    void requestDeletionForOwner(Long ownerId, Instant requestedAt);

    // Remaining projects and any scenario deletion error per owner id.
    Map<Long, OwnerDeletionSummary> pendingDeletionSummaries(Collection<Long> ownerIds);
}
