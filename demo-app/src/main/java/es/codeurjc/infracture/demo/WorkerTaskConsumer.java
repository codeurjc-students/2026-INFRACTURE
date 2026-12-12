package es.codeurjc.infracture.demo;

import com.rabbitmq.client.Channel;
import es.codeurjc.infracture.demo.TaskTopology.TaskMessage;
import es.codeurjc.infracture.demo.WorkerResultStore.TaskResult;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.core.ReturnedMessage;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.amqp.rabbit.listener.api.ChannelAwareMessageListener;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

// Consumes tasks from infracture.tasks with manual ACK and bounded retries tracked by the x-attempt header.
// Delivery is at-least-once: optional result persistence completes before manual ACK, results_written records
// newly persisted outcomes as soon as the store confirms them, and task outcome counters update only after the
// broker confirms any retry/failure publication and manual ACK returns without error. processing_time_avg_ms
// measures the simulated processing duration excluding result-store I/O.
@Component
@ConditionalOnExpression("!'${QUEUE_URL:}'.isEmpty() && '${APP_ROLE:}' == 'worker'")
public class WorkerTaskConsumer implements ChannelAwareMessageListener {

    private static final Logger log = LoggerFactory.getLogger(WorkerTaskConsumer.class);

    private final RabbitTemplate template;
    private final JsonMapper jsonMapper;
    private final Optional<WorkerResultStore> resultStore;
    private final String workerName;
    private final int processingMs;
    private final int failurePercent;
    private final int maxAttempts;
    private final long confirmTimeoutMs;
    private final long requeueBackoffMs;
    private final Counter tasksCompleted;
    private final Counter tasksRetried;
    private final Counter tasksFailed;
    private final Counter resultsWritten;
    private final Counter resultsWriteFailed;
    private volatile BooleanSupplier running = () -> true;
    private long totalProcessingNanos;
    private long recordedTasks;

    WorkerTaskConsumer(
            RabbitTemplate template,
            JsonMapper jsonMapper,
            MeterRegistry registry,
            int processingMs,
            int failurePercent,
            int maxAttempts,
            long confirmTimeoutMs,
            long requeueBackoffMs) {
        this(template, jsonMapper, registry, Optional.empty(), "worker", processingMs, failurePercent, maxAttempts,
                confirmTimeoutMs, requeueBackoffMs);
    }

    @Autowired
    public WorkerTaskConsumer(
            RabbitTemplate template,
            JsonMapper jsonMapper,
            MeterRegistry registry,
            Optional<WorkerResultStore> resultStore,
            @Value("${COMPONENT_NAME:worker}") String workerName,
            @Value("${PROCESSING_MS:100}") int processingMs,
            @Value("${FAILURE_PERCENT:0}") int failurePercent,
            @Value("${MAX_ATTEMPTS:3}") int maxAttempts,
            @Value("${WORKER_CONFIRM_TIMEOUT_MS:2000}") long confirmTimeoutMs,
            @Value("${WORKER_REQUEUE_BACKOFF_MS:1000}") long requeueBackoffMs) {
        this.template = template;
        this.jsonMapper = jsonMapper;
        this.resultStore = resultStore;
        this.workerName = workerName;
        this.processingMs = processingMs;
        this.failurePercent = failurePercent;
        this.maxAttempts = maxAttempts;
        this.confirmTimeoutMs = confirmTimeoutMs;
        this.requeueBackoffMs = requeueBackoffMs;
        this.tasksCompleted = Counter.builder("infracture.worker.tasks.completed").register(registry);
        this.tasksRetried = Counter.builder("infracture.worker.tasks.retried").register(registry);
        this.tasksFailed = Counter.builder("infracture.worker.tasks.failed").register(registry);
        if (resultStore.isPresent()) {
            this.resultsWritten = Counter.builder("infracture.worker.results.written").register(registry);
            this.resultsWriteFailed = Counter.builder("infracture.worker.results.write.failed").register(registry);
        } else {
            this.resultsWritten = null;
            this.resultsWriteFailed = null;
        }
        Gauge.builder("infracture.worker.processing.time.avg.ms", this, WorkerTaskConsumer::averageProcessingMs)
                .register(registry);
    }

    void setRunningSupplier(BooleanSupplier running) {
        this.running = running;
    }

    // Every exit path settles the delivery unless shutdown/interruption closed the consumer, because in MANUAL
    // ACK mode Spring AMQP does not nack an uncaught listener exception and prefetch=1 would stall forever.
    @Override
    public void onMessage(Message message, Channel channel) {
        long deliveryTag = message.getMessageProperties().getDeliveryTag();
        boolean settled = false;
        try {
            TaskMessage task = parseTask(message.getBody(), deliveryTag);
            if (task == null) {
                if (!running.getAsBoolean() || !channel.isOpen()) {
                    return;
                }
                channel.basicReject(deliveryTag, false);
                settled = true;
                return;
            }

            int attempt = readAttempt(message.getMessageProperties());
            long startedNanos = System.nanoTime();
            if (processingMs > 0) {
                Thread.sleep(processingMs);
            }
            long processingNanos = System.nanoTime() - startedNanos;
            if (!running.getAsBoolean() || !channel.isOpen()) {
                return;
            }

            boolean failed = shouldFail(task.id(), attempt, failurePercent);
            if (!failed && resultStore.isPresent()) {
                try {
                    boolean written = resultStore.get()
                            .save(new TaskResult(task.id(), task.sequence(), workerName, attempt, Instant.now()));
                    if (written) {
                        resultsWritten.increment();
                    }
                } catch (RuntimeException ex) {
                    if (isShutdownOrInterruption(ex)) {
                        if (hasInterruptedCause(ex)) {
                            Thread.currentThread().interrupt();
                        }
                        return;
                    }
                    resultsWriteFailed.increment();
                    log.warn("Task {} result write failed on attempt {}/{} ({})", task.id(), attempt, maxAttempts,
                            ex.getClass().getSimpleName());
                    failed = true;
                }
            }

            if (!failed) {
                if (!running.getAsBoolean() || !channel.isOpen()) {
                    return;
                }
                channel.basicAck(deliveryTag, false);
                settled = true;
                recordProcessingTime(processingNanos);
                tasksCompleted.increment();
                return;
            }

            boolean exhausted = attempt >= maxAttempts;
            String targetQueue = exhausted ? TaskTopology.FAILED_QUEUE : TaskTopology.TASKS_QUEUE;
            int nextAttempt = exhausted ? attempt : attempt + 1;
            if (!running.getAsBoolean() || !channel.isOpen()) {
                return;
            }

            boolean confirmed = publishConfirmed(task.id(), message.getBody(), targetQueue, nextAttempt, exhausted);
            if (!confirmed) {
                if (requeueBackoffMs > 0) {
                    Thread.sleep(requeueBackoffMs);
                }
                if (running.getAsBoolean() && channel.isOpen()) {
                    channel.basicNack(deliveryTag, false, true);
                    settled = true;
                }
                return;
            }

            if (!channel.isOpen()) {
                return;
            }
            channel.basicAck(deliveryTag, false);
            settled = true;
            recordProcessingTime(processingNanos);
            if (exhausted) {
                tasksFailed.increment();
                log.warn("Task {} exhausted {}/{} attempts; routed to {}", task.id(), attempt, maxAttempts,
                        TaskTopology.FAILED_QUEUE);
            } else {
                tasksRetried.increment();
                log.debug("Task {} failed on attempt {}/{}; republished for retry", task.id(), attempt, maxAttempts);
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        } catch (Exception ex) {
            log.warn("Worker failed handling deliveryTag={} ({})", deliveryTag, ex.getClass().getSimpleName());
            if (!settled && running.getAsBoolean() && channel.isOpen()) {
                try {
                    channel.basicReject(deliveryTag, false);
                } catch (Exception rejectEx) {
                    log.warn("Failed to reject deliveryTag={} ({})", deliveryTag,
                            rejectEx.getClass().getSimpleName());
                }
            }
        }
    }

    private boolean isShutdownOrInterruption(Throwable ex) {
        return !running.getAsBoolean() || Thread.currentThread().isInterrupted() || hasInterruptedCause(ex);
    }

    private static boolean hasInterruptedCause(Throwable ex) {
        Throwable current = ex;
        for (int depth = 0; current != null && depth < 16; depth++) {
            if (current instanceof InterruptedException) {
                return true;
            }
            current = current.getCause();
        }
        return false;
    }

    private TaskMessage parseTask(byte[] body, long deliveryTag) {
        if (body == null || body.length == 0) {
            log.warn("Rejecting malformed task message (deliveryTag={}, reason=empty body)", deliveryTag);
            return null;
        }
        try {
            TaskMessage task = jsonMapper.readValue(body, TaskMessage.class);
            if (task == null || task.id() == null || task.id().isBlank()) {
                log.warn("Rejecting malformed task message (deliveryTag={}, reason=missing task id)", deliveryTag);
                return null;
            }
            return task;
        } catch (RuntimeException ex) {
            log.warn("Rejecting malformed task message (deliveryTag={}, reason={})", deliveryTag,
                    ex.getClass().getSimpleName());
            return null;
        }
    }

    static int readAttempt(MessageProperties properties) {
        Object raw = properties.getHeader(TaskTopology.ATTEMPT_HEADER);
        if (raw instanceof Number number) {
            int value = number.intValue();
            return value >= TaskTopology.INITIAL_ATTEMPT ? value : TaskTopology.INITIAL_ATTEMPT;
        }
        return TaskTopology.INITIAL_ATTEMPT;
    }

    static boolean shouldFail(String taskId, int failurePercent) {
        return shouldFail(taskId, TaskTopology.INITIAL_ATTEMPT, failurePercent);
    }

    // Repeatable for the same task and attempt, but a retry can succeed.
    static boolean shouldFail(String taskId, int attempt, int failurePercent) {
        if (failurePercent <= 0) {
            return false;
        }
        if (failurePercent >= 100) {
            return true;
        }
        long mixed = UUID.nameUUIDFromBytes((taskId + ":" + attempt).getBytes(StandardCharsets.UTF_8))
                .getLeastSignificantBits();
        return Math.floorMod(mixed, 100L) < failurePercent;
    }

    private boolean publishConfirmed(String taskId, byte[] body, String targetQueue, int nextAttempt, boolean exhausted)
            throws InterruptedException {
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        properties.setContentEncoding(StandardCharsets.UTF_8.name());
        properties.setDeliveryMode(MessageDeliveryMode.PERSISTENT);
        properties.setMessageId(taskId);
        properties.setHeader(TaskTopology.ATTEMPT_HEADER, nextAttempt);
        if (exhausted) {
            properties.setHeader(TaskTopology.FAILED_REASON_HEADER, TaskTopology.MAX_ATTEMPTS_EXCEEDED);
        }
        Message outgoing = new Message(body, properties);
        CorrelationData correlation = new CorrelationData(taskId);
        try {
            template.send("", targetQueue, outgoing, correlation);
            CorrelationData.Confirm confirm = correlation.getFuture().get(confirmTimeoutMs, TimeUnit.MILLISECONDS);
            ReturnedMessage returned = correlation.getReturned();
            if (returned != null) {
                log.warn("Task {} outcome to {} was returned as unroutable (replyCode={}, replyText={})",
                        taskId, targetQueue, returned.getReplyCode(), returned.getReplyText());
                return false;
            }
            if (confirm == null || !confirm.ack()) {
                String reason = confirm == null ? "null confirm" : String.valueOf(confirm.reason());
                log.warn("Task {} outcome to {} was not confirmed by broker (reason={})", taskId, targetQueue, reason);
                return false;
            }
            return true;
        } catch (TimeoutException ex) {
            log.warn("Task {} outcome to {} timed out after {} ms", taskId, targetQueue, confirmTimeoutMs);
            return false;
        } catch (ExecutionException ex) {
            Throwable cause = ex.getCause() != null ? ex.getCause() : ex;
            log.warn("Task {} outcome to {} confirmation failed ({})", taskId, targetQueue,
                    cause.getClass().getSimpleName());
            return false;
        } catch (AmqpException ex) {
            log.warn("Task {} outcome to {} publication failed ({})", taskId, targetQueue,
                    ex.getClass().getSimpleName());
            return false;
        }
    }

    private synchronized void recordProcessingTime(long elapsedNanos) {
        totalProcessingNanos += Math.max(elapsedNanos, 0L);
        recordedTasks++;
    }

    synchronized double averageProcessingMs() {
        return recordedTasks == 0 ? Double.NaN : (totalProcessingNanos / 1_000_000.0) / recordedTasks;
    }
}
