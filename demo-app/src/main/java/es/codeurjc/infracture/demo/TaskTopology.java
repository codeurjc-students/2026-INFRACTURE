package es.codeurjc.infracture.demo;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.rabbit.core.RabbitAdmin;

// Shared RabbitMQ topology and message contract used by QUEUE_PRODUCER and Worker CONSUMER.
// Both declare the exact same durable queues with identical arguments so startup order never conflicts.
public final class TaskTopology {

    public static final String TASKS_QUEUE = "infracture.tasks";
    public static final String FAILED_QUEUE = "infracture.tasks.failed";
    public static final String ATTEMPT_HEADER = "x-attempt";
    public static final String FAILED_REASON_HEADER = "x-failed-reason";
    public static final String MAX_ATTEMPTS_EXCEEDED = "MAX_ATTEMPTS_EXCEEDED";
    public static final int INITIAL_ATTEMPT = 1;
    public static final int MAX_WORK_MS = 5000;
    public static final int MIN_PROCESSING_MS = 0;
    public static final int MAX_PROCESSING_MS = 5000;
    public static final int MIN_CONCURRENCY = 1;
    public static final int MAX_CONCURRENCY = 20;
    public static final int MIN_FAILURE_PERCENT = 0;
    public static final int MAX_FAILURE_PERCENT = 100;
    public static final int MIN_MAX_ATTEMPTS = 1;
    public static final int MAX_MAX_ATTEMPTS = 5;
    public static final int MIN_QUERY_DELAY_MS = 0;
    public static final int MAX_QUERY_DELAY_MS = 1000;

    private TaskTopology() {
    }

    public static Queue tasksQueue() {
        return new Queue(TASKS_QUEUE, true, false, false);
    }

    public static Queue failedQueue() {
        return new Queue(FAILED_QUEUE, true, false, false);
    }

    public static void declareQueues(RabbitAdmin admin) {
        admin.declareQueue(tasksQueue());
        admin.declareQueue(failedQueue());
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record TaskMessage(String id, String producer, Instant createdAt, Integer workMs, Long sequence) {
    }
}
