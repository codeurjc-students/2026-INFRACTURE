package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.rabbitmq.client.Channel;
import es.codeurjc.infracture.demo.TaskTopology.TaskMessage;
import es.codeurjc.infracture.demo.WorkerResultStore.TaskResult;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpConnectException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.core.ReturnedMessage;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import tools.jackson.databind.json.JsonMapper;

// Unit tests for DemoStartupValidator and WorkerTaskConsumer: ACK ordering, deterministic failure,
// bounded retries, exhaustion, poison messages, uncaught runtime exceptions, and shutdown/interruption.
class WorkerTaskConsumerTests {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void validatesStartupRoleModeAndWorkerParameterBounds() {
        assertThatCode(() -> DemoStartupValidator.validate("http", "STATELESS", null, null, null, null))
                .doesNotThrowAnyException();
        assertThatCode(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                "100", "0", "3")).doesNotThrowAnyException();
        assertThatCode(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                null, null, null)).doesNotThrowAnyException();

        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("unknown", "CONSUMER", "amqp://broker:5672",
                        "0", "0", "1"))
                .withMessageContaining("APP_ROLE=unknown");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "STATELESS", "amqp://broker:5672",
                        "0", "0", "1"))
                .withMessageContaining("APP_MODE=STATELESS");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "", "0", "0", "1"))
                .withMessageContaining("QUEUE_URL");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "5001", "0", "1"))
                .withMessageContaining("PROCESSING_MS");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "101", "1"))
                .withMessageContaining("FAILURE_PERCENT");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "0", "0"))
                .withMessageContaining("MAX_ATTEMPTS");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "abc", "0", "3"))
                .withMessageContaining("PROCESSING_MS");

        // Valid optional PostgreSQL and Redis result destinations.
        assertThatCode(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                "100", "0", "3", "postgresql://c-db:5432/app", "app", null)).doesNotThrowAnyException();
        assertThatCode(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                "100", "0", "3", "redis://c-cache:6379", null, "1800")).doesNotThrowAnyException();
        assertThatCode(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                "100", "0", "3", "redis://c-cache:6379", null, null)).doesNotThrowAnyException();

        // Invalid RESULT_URL / user / TTL fail fast without echoing credentials.
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "0", "3", "http://secret-host:8080/db", "app", null))
                .withMessageContaining("Unsupported RESULT_URL scheme")
                .withMessageNotContaining("secret-host");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "0", "3", "not a uri://secret", "app", null))
                .withMessageContaining("RESULT_URL")
                .withMessageNotContaining("secret");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "0", "3", "postgresql://c-db:5432/", "app", null))
                .withMessageContaining("database name");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "0", "3", "postgresql://c-db:5432/app", "", null))
                .withMessageContaining("RESULT_USER");
        assertThatIllegalStateException()
                .isThrownBy(() -> DemoStartupValidator.validate("worker", "CONSUMER", "amqp://broker:5672",
                        "100", "0", "3", "redis://c-cache:6379", null, "0"))
                .withMessageContaining("RESULT_TTL_SECONDS");
    }

    @Test
    void acknowledgesCompletedTaskAfterProcessingAndRecordsAverageProcessingTime() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 15, 0, 3, 200, 0);
        Channel channel = openChannel();

        assertThat(consumer.averageProcessingMs()).isNaN();

        // Message carries workMs=5000, but Worker always applies its own configured processingMs (15 ms).
        Message message = taskMessage("task-ok-1", 1, 7L, 5000);
        consumer.onMessage(message, channel);

        verify(channel).basicAck(7L, false);
        verify(channel, never()).basicNack(anyLong(), anyBoolean(), anyBoolean());
        verify(template, never()).send(any(), any(), any(Message.class), any(CorrelationData.class));
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isEqualTo(1.0);
        assertThat(registry.counter("infracture.worker.tasks.retried").count()).isZero();
        assertThat(registry.counter("infracture.worker.tasks.failed").count()).isZero();
        assertThat(registry.find("infracture.worker.results.written").counter()).isNull();
        assertThat(registry.find("infracture.worker.results.write.failed").counter()).isNull();
        assertThat(consumer.averageProcessingMs()).isGreaterThanOrEqualTo(10.0).isLessThan(1000.0);
    }

    @Test
    void persistsResultBeforeManualAckAndSkipsDoubleCountOnIdempotentRedelivery() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        WorkerResultStore store = mock(WorkerResultStore.class);
        when(store.save(any(TaskResult.class))).thenReturn(true, false);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, Optional.of(store),
                "tasks-worker", 0, 0, 3, 200, 0);
        Channel channel = openChannel();

        consumer.onMessage(taskMessage("task-persist-1", 1, 61L, null), channel);
        consumer.onMessage(taskMessage("task-persist-1", 1, 62L, null), channel);

        InOrder order = inOrder(store, channel);
        ArgumentCaptor<TaskResult> saved = ArgumentCaptor.forClass(TaskResult.class);
        order.verify(store).save(saved.capture());
        order.verify(channel).basicAck(61L, false);
        order.verify(store).save(any(TaskResult.class));
        order.verify(channel).basicAck(62L, false);

        assertThat(saved.getValue().taskId()).isEqualTo("task-persist-1");
        assertThat(saved.getValue().sequence()).isEqualTo(1L);
        assertThat(saved.getValue().worker()).isEqualTo("tasks-worker");
        assertThat(saved.getValue().attempts()).isEqualTo(1);
        assertThat(saved.getValue().processedAt()).isNotNull();
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isEqualTo(2.0);
        assertThat(registry.counter("infracture.worker.results.written").count()).isEqualTo(1.0);
        assertThat(registry.counter("infracture.worker.results.write.failed").count()).isZero();
    }

    @Test
    void doesNotPersistResultWhenSimulatedTaskProcessingFails() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        confirmPublishes(template, TaskTopology.TASKS_QUEUE);
        WorkerResultStore store = mock(WorkerResultStore.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, Optional.of(store),
                "tasks-worker", 0, 100, 3, 200, 0);
        Channel channel = openChannel();

        consumer.onMessage(taskMessage("task-sim-fail", 1, 63L, null), channel);

        verify(store, never()).save(any());
        verify(channel).basicAck(63L, false);
        assertThat(registry.counter("infracture.worker.tasks.retried").count()).isEqualTo(1.0);
        assertThat(registry.counter("infracture.worker.results.written").count()).isZero();
        assertThat(registry.counter("infracture.worker.results.write.failed").count()).isZero();
    }

    @Test
    void routesResultWriteFailuresIntoBoundedRetriesAndExhaustionWithoutLeakingCredentials() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        confirmPublishes(template, TaskTopology.TASKS_QUEUE);
        confirmPublishes(template, TaskTopology.FAILED_QUEUE);
        WorkerResultStore store = mock(WorkerResultStore.class);
        doThrow(new RuntimeException("connection failed password=top-secret-pw")).when(store).save(any());
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, Optional.of(store),
                "tasks-worker", 0, 0, 2, 200, 0);
        Channel channel = openChannel();

        Logger logger = (Logger) LoggerFactory.getLogger(WorkerTaskConsumer.class);
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        logger.addAppender(logs);
        try {
            // Attempt 1/2 -> republished to infracture.tasks with x-attempt=2.
            consumer.onMessage(taskMessage("task-store-down", 1, 71L, null), channel);
            // Attempt 2/2 -> exhausted, routed to infracture.tasks.failed.
            consumer.onMessage(taskMessage("task-store-down", 2, 72L, null), channel);

            ArgumentCaptor<Message> sent = ArgumentCaptor.forClass(Message.class);
            verify(template).send(eq(""), eq(TaskTopology.TASKS_QUEUE), sent.capture(), any(CorrelationData.class));
            assertThat((Integer) sent.getValue().getMessageProperties().getHeader(TaskTopology.ATTEMPT_HEADER))
                    .isEqualTo(2);
            verify(template).send(eq(""), eq(TaskTopology.FAILED_QUEUE), sent.capture(), any(CorrelationData.class));
            assertThat((String) sent.getValue().getMessageProperties().getHeader(TaskTopology.FAILED_REASON_HEADER))
                    .isEqualTo(TaskTopology.MAX_ATTEMPTS_EXCEEDED);
            verify(channel).basicAck(71L, false);
            verify(channel).basicAck(72L, false);
            verify(channel, never()).basicReject(anyLong(), anyBoolean());
            assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();
            assertThat(registry.counter("infracture.worker.tasks.retried").count()).isEqualTo(1.0);
            assertThat(registry.counter("infracture.worker.tasks.failed").count()).isEqualTo(1.0);
            assertThat(registry.counter("infracture.worker.results.written").count()).isZero();
            assertThat(registry.counter("infracture.worker.results.write.failed").count()).isEqualTo(2.0);
            assertThat(logs.list).isNotEmpty().allSatisfy(
                    event -> assertThat(event.getFormattedMessage()).doesNotContain("top-secret-pw"));
        } finally {
            logger.detachAppender(logs);
            logs.stop();
        }
    }

    @Test
    void doesNotCountOrRepublishResultWriteErrorInterruptedByShutdown() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        WorkerResultStore store = mock(WorkerResultStore.class);
        doThrow(new RuntimeException("aborted", new InterruptedException("shutdown"))).when(store).save(any());
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, Optional.of(store),
                "tasks-worker", 0, 0, 3, 200, 0);
        Channel channel = openChannel();

        AtomicBoolean interruptedAfter = new AtomicBoolean(false);
        Thread workerThread = new Thread(() -> {
            consumer.onMessage(taskMessage("task-shutdown-save", 1, 81L, null), channel);
            interruptedAfter.set(Thread.currentThread().isInterrupted());
        });
        workerThread.start();
        workerThread.join(2000);

        assertThat(interruptedAfter).isTrue();
        verify(channel, never()).basicAck(anyLong(), anyBoolean());
        verify(channel, never()).basicNack(anyLong(), anyBoolean(), anyBoolean());
        verify(channel, never()).basicReject(anyLong(), anyBoolean());
        verify(template, never()).send(any(), any(), any(Message.class), any(CorrelationData.class));
        assertThat(registry.counter("infracture.worker.results.write.failed").count()).isZero();
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();
    }

    @Test
    void republishesFailedTaskWithIncrementedAttemptAndAcksOnlyAfterConfirm() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        confirmPublishes(template, TaskTopology.TASKS_QUEUE);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 0, 100, 3, 200, 0);
        Channel channel = openChannel();

        consumer.onMessage(taskMessage("task-retry-1", 1, 11L, null), channel);

        ArgumentCaptor<Message> sent = ArgumentCaptor.forClass(Message.class);
        verify(template).send(eq(""), eq(TaskTopology.TASKS_QUEUE), sent.capture(), any(CorrelationData.class));
        assertThat(sent.getValue().getMessageProperties().getDeliveryMode()).isEqualTo(MessageDeliveryMode.PERSISTENT);
        assertThat(sent.getValue().getMessageProperties().getMessageId()).isEqualTo("task-retry-1");
        assertThat((Integer) sent.getValue().getMessageProperties().getHeader(TaskTopology.ATTEMPT_HEADER))
                .isEqualTo(2);
        assertThat((Object) sent.getValue().getMessageProperties().getHeader(TaskTopology.FAILED_REASON_HEADER))
                .isNull();

        verify(channel).basicAck(11L, false);
        assertThat(registry.counter("infracture.worker.tasks.retried").count()).isEqualTo(1.0);
        assertThat(registry.counter("infracture.worker.tasks.failed").count()).isZero();
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();
    }

    @Test
    void routesExhaustedTaskToFailedQueueAndAcksOnlyAfterConfirm() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        confirmPublishes(template, TaskTopology.FAILED_QUEUE);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 0, 100, 3, 200, 0);
        Channel channel = openChannel();

        consumer.onMessage(taskMessage("task-exhaust-1", 3, 12L, null), channel);

        ArgumentCaptor<Message> sent = ArgumentCaptor.forClass(Message.class);
        verify(template).send(eq(""), eq(TaskTopology.FAILED_QUEUE), sent.capture(), any(CorrelationData.class));
        assertThat((Integer) sent.getValue().getMessageProperties().getHeader(TaskTopology.ATTEMPT_HEADER))
                .isEqualTo(3);
        assertThat((String) sent.getValue().getMessageProperties().getHeader(TaskTopology.FAILED_REASON_HEADER))
                .isEqualTo(TaskTopology.MAX_ATTEMPTS_EXCEEDED);

        verify(channel).basicAck(12L, false);
        assertThat(registry.counter("infracture.worker.tasks.failed").count()).isEqualTo(1.0);
        assertThat(registry.counter("infracture.worker.tasks.retried").count()).isZero();
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();
    }

    @Test
    void nacksWithRequeueAndNeverAcksWhenOutcomePublishIsNotConfirmed() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 0, 100, 3, 40, 0);
        Channel channel = openChannel();

        // 1. Broker NACK
        doAnswer(invocation -> {
            CorrelationData data = invocation.getArgument(3);
            data.getFuture().complete(new CorrelationData.Confirm(false, "quota"));
            return null;
        }).when(template).send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class), any(CorrelationData.class));
        consumer.onMessage(taskMessage("task-nack", 1, 21L, null), channel);
        verify(channel).basicNack(21L, false, true);

        // 2. Returned as unroutable
        doAnswer(invocation -> {
            Message msg = invocation.getArgument(2);
            CorrelationData data = invocation.getArgument(3);
            data.setReturned(new ReturnedMessage(msg, 312, "NO_ROUTE", "", TaskTopology.FAILED_QUEUE));
            data.getFuture().complete(new CorrelationData.Confirm(true, null));
            return null;
        }).when(template).send(eq(""), eq(TaskTopology.FAILED_QUEUE), any(Message.class), any(CorrelationData.class));
        consumer.onMessage(taskMessage("task-returned", 3, 22L, null), channel);
        verify(channel).basicNack(22L, false, true);

        // 3. Confirm timeout
        doAnswer(_ -> null).when(template)
                .send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class), any(CorrelationData.class));
        consumer.onMessage(taskMessage("task-timeout", 1, 23L, null), channel);
        verify(channel).basicNack(23L, false, true);

        // 4. Broker exception
        doThrow(new AmqpConnectException(new RuntimeException("secret-broker-pw"))).when(template)
                .send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class), any(CorrelationData.class));
        consumer.onMessage(taskMessage("task-down", 1, 24L, null), channel);
        verify(channel).basicNack(24L, false, true);

        verify(channel, never()).basicAck(anyLong(), anyBoolean());
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();
        assertThat(registry.counter("infracture.worker.tasks.retried").count()).isZero();
        assertThat(registry.counter("infracture.worker.tasks.failed").count()).isZero();
    }

    @Test
    void rejectsMalformedMessagesWithoutLoggingPayloadBody() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 0, 0, 3, 100, 0);
        Channel channel = openChannel();
        Logger logger = (Logger) LoggerFactory.getLogger(WorkerTaskConsumer.class);
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        logger.addAppender(logs);
        try {
            MessageProperties invalidProps = new MessageProperties();
            invalidProps.setDeliveryTag(31L);
            consumer.onMessage(new Message("{\"secret\":\"never-log-me\"".getBytes(StandardCharsets.UTF_8),
                    invalidProps), channel);

            MessageProperties missingIdProps = new MessageProperties();
            missingIdProps.setDeliveryTag(32L);
            consumer.onMessage(new Message("{\"producer\":\"orders-api\"}".getBytes(StandardCharsets.UTF_8),
                    missingIdProps), channel);

            verify(channel).basicReject(31L, false);
            verify(channel).basicReject(32L, false);
            verify(channel, never()).basicAck(anyLong(), anyBoolean());
            assertThat(registry.counter("infracture.worker.tasks.failed").count()).isZero();
            assertThat(logs.list).hasSize(2).allSatisfy(event -> {
                assertThat(event.getLevel()).isEqualTo(Level.WARN);
                assertThat(event.getFormattedMessage()).doesNotContain("never-log-me");
            });
        } finally {
            logger.detachAppender(logs);
            logs.stop();
        }
    }

    @Test
    void rejectsDeliveryOnUnexpectedRuntimeExceptionSoPrefetchOneNeverStalls() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        doThrow(new RuntimeException("unexpected boom")).when(template)
                .send(any(), any(), any(Message.class), any(CorrelationData.class));
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 0, 100, 3, 100, 0);
        Channel channel = openChannel();

        consumer.onMessage(taskMessage("task-boom", 1, 41L, null), channel);

        verify(channel).basicReject(41L, false);
        verify(channel, never()).basicAck(anyLong(), anyBoolean());
        assertThat(registry.counter("infracture.worker.tasks.failed").count()).isZero();
    }

    @Test
    void skipsAckAndCountersWhenInterruptedOrChannelClosesDuringProcessing() throws Exception {
        RabbitTemplate template = mock(RabbitTemplate.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        WorkerTaskConsumer consumer = new WorkerTaskConsumer(template, json, registry, 50, 0, 3, 100, 0);
        Channel closedChannel = mock(Channel.class);
        when(closedChannel.isOpen()).thenReturn(false);

        consumer.onMessage(taskMessage("task-closed", 1, 51L, null), closedChannel);
        verify(closedChannel, never()).basicAck(anyLong(), anyBoolean());
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();

        // Interrupt during sleep: restores interrupt flag, never ACKs or counts.
        WorkerTaskConsumer slowConsumer = new WorkerTaskConsumer(template, json, registry, 5000, 0, 3, 100, 0);
        Channel open = openChannel();
        AtomicBoolean interruptedFlagObserved = new AtomicBoolean(false);
        Thread workerThread = new Thread(() -> {
            slowConsumer.onMessage(taskMessage("task-interrupt", 1, 52L, null), open);
            interruptedFlagObserved.set(Thread.currentThread().isInterrupted());
        });
        workerThread.start();
        Thread.sleep(50);
        workerThread.interrupt();
        workerThread.join(2000);

        assertThat(interruptedFlagObserved).isTrue();
        verify(open, never()).basicAck(anyLong(), anyBoolean());
        assertThat(registry.counter("infracture.worker.tasks.completed").count()).isZero();
    }

    @Test
    void evaluatesDeterministicFailureAndSanitizesAttemptHeader() {
        assertThat(WorkerTaskConsumer.shouldFail("any-id", 0)).isFalse();
        assertThat(WorkerTaskConsumer.shouldFail("any-id", 100)).isTrue();
        // "polygenelubricants" has hashCode() == Integer.MIN_VALUE; floorMod must stay non-negative.
        assertThat("polygenelubricants".hashCode()).isEqualTo(Integer.MIN_VALUE);
        boolean first = WorkerTaskConsumer.shouldFail("polygenelubricants", 50);
        assertThat(WorkerTaskConsumer.shouldFail("polygenelubricants", 50)).isEqualTo(first);

        // 0.5^3 = 12.5% of tasks fail all three attempts.
        int exhausted = 0;
        int total = 400;
        for (int i = 0; i < total; i++) {
            String id = "task-" + i;
            boolean failedAll = true;
            for (int attempt = 1; attempt <= 3; attempt++) {
                if (!WorkerTaskConsumer.shouldFail(id, attempt, 50)) {
                    failedAll = false;
                    break;
                }
            }
            if (failedAll) {
                exhausted++;
            }
        }
        assertThat(exhausted).isBetween(25, 80);

        MessageProperties missing = new MessageProperties();
        assertThat(WorkerTaskConsumer.readAttempt(missing)).isEqualTo(1);

        MessageProperties nonPositive = new MessageProperties();
        nonPositive.setHeader(TaskTopology.ATTEMPT_HEADER, 0);
        assertThat(WorkerTaskConsumer.readAttempt(nonPositive)).isEqualTo(1);

        MessageProperties longHeader = new MessageProperties();
        longHeader.setHeader(TaskTopology.ATTEMPT_HEADER, 3L);
        assertThat(WorkerTaskConsumer.readAttempt(longHeader)).isEqualTo(3);
    }

    private Channel openChannel() {
        Channel channel = mock(Channel.class);
        when(channel.isOpen()).thenReturn(true);
        return channel;
    }

    private void confirmPublishes(RabbitTemplate template, String queue) {
        doAnswer(invocation -> {
            CorrelationData data = invocation.getArgument(3);
            data.getFuture().complete(new CorrelationData.Confirm(true, null));
            return null;
        }).when(template).send(eq(""), eq(queue), any(Message.class), any(CorrelationData.class));
    }

    private Message taskMessage(String id, Integer attempt, long deliveryTag, Integer workMs) {
        byte[] body = json.writeValueAsBytes(new TaskMessage(id, "orders-api", Instant.now(), workMs, 1L));
        MessageProperties props = new MessageProperties();
        props.setDeliveryTag(deliveryTag);
        if (attempt != null) {
            props.setHeader(TaskTopology.ATTEMPT_HEADER, attempt);
        }
        return new Message(body, props);
    }
}
