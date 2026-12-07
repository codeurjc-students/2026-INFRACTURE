package es.codeurjc.infracture.demo;

import java.time.Instant;

// Optional temporary destination for Worker task outcomes (PostgreSQL or Redis).
// Returns true when a new result was written, or false when an earlier delivery already stored that taskId.
public interface WorkerResultStore {

    boolean save(TaskResult result);

    record TaskResult(String taskId, Long sequence, String worker, int attempts, Instant processedAt) {
    }
}
