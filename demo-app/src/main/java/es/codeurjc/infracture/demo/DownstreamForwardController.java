package es.codeurjc.infracture.demo;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

// Fixed routes only, so the gateway is not an open proxy.
@RestController
@ConditionalOnExpression("'${APP_ROLE:}' == 'http' && '${APP_MODE:}' == 'DOWNSTREAM_HTTP'")
public class DownstreamForwardController {

    private final DownstreamClient downstream;

    public DownstreamForwardController(DownstreamClient downstream) {
        this.downstream = downstream;
    }

    @GetMapping("/items/{id}")
    public ResponseEntity<byte[]> readItem(@PathVariable long id) {
        return downstream.forward("GET", "/items/" + id, null);
    }

    @PostMapping(path = "/items", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> createItem(HttpServletRequest request) throws IOException {
        return downstream.forward("POST", "/items", readBoundedRequestBody(request));
    }

    @PutMapping(path = "/items/{id}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> updateItem(@PathVariable long id, HttpServletRequest request) throws IOException {
        return downstream.forward("PUT", "/items/" + id, readBoundedRequestBody(request));
    }

    @PostMapping("/tasks")
    public ResponseEntity<byte[]> createTask(HttpServletRequest request) throws IOException {
        byte[] body = readBoundedRequestBody(request);
        if (body.length > 0 && !isJsonContentType(request.getContentType())) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                    "Content-Type must be application/json");
        }
        return downstream.forward("POST", "/tasks", body);
    }

    private static boolean isJsonContentType(String contentType) {
        if (contentType == null || contentType.isBlank()) {
            return false;
        }
        try {
            return MediaType.APPLICATION_JSON.isCompatibleWith(MediaType.parseMediaType(contentType));
        } catch (IllegalArgumentException _) {
            return false;
        }
    }

    private static byte[] readBoundedRequestBody(HttpServletRequest request) throws IOException {
        try (InputStream stream = request.getInputStream()) {
            byte[] data = stream.readNBytes(DownstreamClient.MAX_BODY_BYTES + 1);
            if (data.length > DownstreamClient.MAX_BODY_BYTES) {
                throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE,
                        "Request body must not exceed %d bytes".formatted(DownstreamClient.MAX_BODY_BYTES));
            }
            return data;
        }
    }
}
