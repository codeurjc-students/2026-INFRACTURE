package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpConnectException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.ReturnedMessage;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

// Unit tests for QUEUE_PRODUCER validation, strict publisher confirms, and URL checks.
class TaskControllerTests {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void rejectsOutOfRangeWorkMsAndNegativeSequenceBeforePublishing() {
        TaskPublisher publisher = mock(TaskPublisher.class);
        TaskController controller = new TaskController(publisher);

        assertThatThrownBy(() -> controller.create(new TaskController.TaskRequest(-1, null)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> controller.create(new TaskController.TaskRequest(5001, null)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> controller.create(new TaskController.TaskRequest(100, -1L)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void declaresTasksAndFailedQueuesOnStartup() {
        RabbitAdmin admin = mock(RabbitAdmin.class);
        RabbitTemplate template = mock(RabbitTemplate.class);
        TaskPublisher publisher = new TaskPublisher(admin, template, json, new SimpleMeterRegistry(), "orders-api", 200);
        TaskController controller = new TaskController(publisher);

        controller.prepareTopology();

        ArgumentCaptor<Queue> captor = ArgumentCaptor.forClass(Queue.class);
        verify(admin, times(2)).declareQueue(captor.capture());
        assertThat(captor.getAllValues()).extracting(Queue::getName)
                .containsExactly(TaskTopology.TASKS_QUEUE, TaskTopology.FAILED_QUEUE);
        assertThat(captor.getAllValues()).allSatisfy(queue -> {
            assertThat(queue.isDurable()).isTrue();
            assertThat(queue.isExclusive()).isFalse();
            assertThat(queue.isAutoDelete()).isFalse();
        });
    }

    @Test
    void returns503AndCountsFailureWhenBrokerNacksReturnsUnroutableTimesOutOrIsDown() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        RabbitAdmin admin = mock(RabbitAdmin.class);
        RabbitTemplate template = mock(RabbitTemplate.class);
        TaskPublisher publisher = new TaskPublisher(admin, template, json, registry, "orders-api", 50);
        Logger logger = (Logger) LoggerFactory.getLogger(TaskPublisher.class);
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        logger.addAppender(logs);
        try {
            // 1. Broker nack
            doAnswer(invocation -> {
                CorrelationData data = invocation.getArgument(3);
                data.getFuture().complete(new CorrelationData.Confirm(false, "nack-quota"));
                return null;
            }).when(template).send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class),
                    any(CorrelationData.class));
            assertThatThrownBy(() -> publisher.publish(10, 1L))
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));

            // 2. Acked by broker but returned as unroutable (queue missing)
            doAnswer(invocation -> {
                Message msg = invocation.getArgument(2);
                CorrelationData data = invocation.getArgument(3);
                data.setReturned(new ReturnedMessage(msg, 312, "NO_ROUTE", "", TaskTopology.TASKS_QUEUE));
                data.getFuture().complete(new CorrelationData.Confirm(true, null));
                return null;
            }).when(template).send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class),
                    any(CorrelationData.class));
            assertThatThrownBy(() -> publisher.publish(10, 2L))
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));

            // 3. Confirm timeout (future never completes)
            doAnswer(_ -> null).when(template)
                    .send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class), any(CorrelationData.class));
            assertThatThrownBy(() -> publisher.publish(10, 3L))
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));

            // 4. Broker unreachable (never leaks credentials or payload)
            doThrow(new AmqpConnectException(new RuntimeException("secret-pass refused"))).when(template)
                    .send(eq(""), eq(TaskTopology.TASKS_QUEUE), any(Message.class), any(CorrelationData.class));
            assertThatThrownBy(() -> publisher.publish(10, 4L))
                    .isInstanceOfSatisfying(ResponseStatusException.class, ex -> {
                        assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                        assertThat(ex.getReason()).doesNotContain("secret-pass");
                    });

            assertThat(registry.counter("infracture.tasks.published").count()).isZero();
            assertThat(registry.counter("infracture.tasks.publish.failed").count()).isEqualTo(4.0);
            assertThat(logs.list).hasSize(4).allSatisfy(event -> {
                assertThat(event.getLevel()).isEqualTo(Level.WARN);
                assertThat(event.getFormattedMessage()).doesNotContain("secret-pass");
                assertThat(event.getFormattedMessage()).doesNotContain("\"workMs\"");
            });
            assertThat(logs.list.get(0).getFormattedMessage()).contains("nack-quota");
            assertThat(logs.list.get(1).getFormattedMessage()).contains("312").contains("NO_ROUTE");
            assertThat(logs.list.get(2).getFormattedMessage()).contains("TimeoutException");
            assertThat(logs.list.get(3).getFormattedMessage()).contains("AmqpConnectException");
        } finally {
            logger.detachAppender(logs);
            logs.stop();
        }
    }

    @Test
    void rejectsInvalidQueueUrlScheme() {
        QueueConfiguration config = new QueueConfiguration();

        assertThatIllegalStateException()
                .isThrownBy(() -> config.rabbitConnectionFactory("http://broker:5672", "app", "pw"))
                .withMessageContaining("amqp://");
    }
}
