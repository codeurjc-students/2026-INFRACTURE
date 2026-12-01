package es.codeurjc.infracture.demo;

import es.codeurjc.infracture.demo.TaskPublisher.PublishedTask;
import jakarta.annotation.PostConstruct;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

// The controlled API of QUEUE_PRODUCER: validates incoming tasks and publishes them to RabbitMQ.
@RestController
@RequestMapping("/tasks")
@ConditionalOnExpression("!'${QUEUE_URL:}'.isEmpty() && '${APP_ROLE:}' == 'http'")
public class TaskController {

    private final TaskPublisher publisher;

    public TaskController(TaskPublisher publisher) {
        this.publisher = publisher;
    }

    // Declare the queues before accepting traffic: a broker the producer cannot prepare stops startup so the
    // container never reports healthy.
    @PostConstruct
    void prepareTopology() {
        publisher.declareTopology();
    }

    @PostMapping
    public ResponseEntity<PublishedTask> create(@RequestBody(required = false) TaskRequest request) {
        Integer workMs = request == null ? null : request.workMs();
        Long sequence = request == null ? null : request.sequence();
        validate(workMs, sequence);
        return ResponseEntity.accepted().body(publisher.publish(workMs, sequence));
    }

    private static void validate(Integer workMs, Long sequence) {
        if (workMs != null && (workMs < 0 || workMs > TaskTopology.MAX_WORK_MS)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "workMs must be between 0 and %d".formatted(TaskTopology.MAX_WORK_MS));
        }
        if (sequence != null && sequence < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "sequence must not be negative");
        }
    }

    public record TaskRequest(Integer workMs, Long sequence) {
    }
}
