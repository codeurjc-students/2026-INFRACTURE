package es.codeurjc.infracture.demo;

import com.fasterxml.jackson.annotation.JsonInclude;
import es.codeurjc.infracture.demo.TaskTopology.TaskMessage;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.core.ReturnedMessage;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

// Publishes persistent task messages to RabbitMQ with mandatory routing and synchronous publisher confirms.
// Never acknowledges a task unless the broker confirms receipt and did not return it as unroutable.
// `infracture.tasks.publish.failed` counts unconfirmed publications: a confirmation timeout returns 503 even if
// the broker later accepts the in-flight message, and a client retry creates a new task id.
@Component
@ConditionalOnProperty(name = "QUEUE_URL")
public class TaskPublisher {

    private static final Logger log = LoggerFactory.getLogger(TaskPublisher.class);
    private static final String QUEUED_STATUS = "QUEUED";

    private final RabbitAdmin admin;
    private final RabbitTemplate template;
    private final JsonMapper jsonMapper;
    private final String componentName;
    private final long confirmTimeoutMs;
    private final Counter published;
    private final Counter publishFailed;

    public TaskPublisher(
            RabbitAdmin admin,
            RabbitTemplate template,
            JsonMapper jsonMapper,
            MeterRegistry registry,
            @Value("${COMPONENT_NAME}") String componentName,
            @Value("${TASK_PUBLISH_TIMEOUT_MS:2000}") long confirmTimeoutMs) {
        this.admin = admin;
        this.template = template;
        this.jsonMapper = jsonMapper;
        this.componentName = componentName;
        this.confirmTimeoutMs = confirmTimeoutMs;
        this.published = Counter.builder("infracture.tasks.published").register(registry);
        this.publishFailed = Counter.builder("infracture.tasks.publish.failed").register(registry);
    }

    public void declareTopology() {
        admin.declareQueue(TaskTopology.tasksQueue());
        admin.declareQueue(TaskTopology.failedQueue());
    }

    public PublishedTask publish(Integer workMs, Long sequence) {
        TaskMessage payload = new TaskMessage(UUID.randomUUID().toString(), componentName, Instant.now(), workMs,
                sequence);
        byte[] body = jsonMapper.writeValueAsBytes(payload);
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        properties.setContentEncoding(StandardCharsets.UTF_8.name());
        properties.setDeliveryMode(MessageDeliveryMode.PERSISTENT);
        properties.setMessageId(payload.id());
        properties.setHeader(TaskTopology.ATTEMPT_HEADER, TaskTopology.INITIAL_ATTEMPT);
        Message message = new Message(body, properties);

        CorrelationData correlation = new CorrelationData(payload.id());
        try {
            template.send("", TaskTopology.TASKS_QUEUE, message, correlation);
            CorrelationData.Confirm confirm = correlation.getFuture().get(confirmTimeoutMs, TimeUnit.MILLISECONDS);
            ReturnedMessage returned = correlation.getReturned();
            if (returned != null) {
                log.warn("Task {} was returned by broker as unroutable (replyCode={}, replyText={})",
                        payload.id(), returned.getReplyCode(), returned.getReplyText());
                throw publishFailure("The broker did not confirm task publication");
            }
            if (confirm == null || !confirm.ack()) {
                String nackReason = confirm == null ? "null confirm" : String.valueOf(confirm.reason());
                log.warn("Task {} publication was not acknowledged by broker (reason={})",
                        payload.id(), nackReason);
                throw publishFailure("The broker did not confirm task publication");
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            log.warn("Task {} publication interrupted before broker confirmation ({})",
                    payload.id(), ex.getClass().getSimpleName());
            throw publishFailure("Task publication was interrupted before broker confirmation");
        } catch (TimeoutException ex) {
            log.warn("Task {} publication unconfirmed after {} ms ({})",
                    payload.id(), confirmTimeoutMs, ex.getClass().getSimpleName());
            throw publishFailure("Timed out waiting for broker confirmation");
        } catch (ExecutionException ex) {
            Throwable cause = ex.getCause() != null ? ex.getCause() : ex;
            log.warn("Task {} publication confirmation failed ({})",
                    payload.id(), cause.getClass().getSimpleName());
            throw publishFailure("The message broker is unavailable");
        } catch (AmqpException ex) {
            log.warn("Task {} publication failed ({})",
                    payload.id(), ex.getClass().getSimpleName());
            throw publishFailure("The message broker is unavailable");
        }

        published.increment();
        return new PublishedTask(payload.id(), TaskTopology.TASKS_QUEUE, QUEUED_STATUS, workMs, sequence);
    }

    private ResponseStatusException publishFailure(String reason) {
        publishFailed.increment();
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, reason);
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PublishedTask(String id, String queue, String status, Integer workMs, Long sequence) {
    }
}
