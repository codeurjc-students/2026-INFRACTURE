package es.codeurjc.infracture.shared.api;

import io.swagger.v3.oas.annotations.Hidden;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.webmvc.error.ErrorController;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Replaces Spring Boot's BasicErrorController so servlet-level error dispatches always return RFC 9457 ProblemDetail
 * instead of Whitelabel HTML or internal details.
 */
@Hidden
@RestController
public class ApiErrorController implements ErrorController {

    @RequestMapping("/error")
    public ResponseEntity<ProblemDetail> handleError(HttpServletRequest request) {
        HttpStatus status = resolveStatus(request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE));
        String detail = status.is5xxServerError()
                ? "An unexpected error occurred."
                : status.getReasonPhrase();
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(body);
    }

    static HttpStatus resolveStatus(Object rawStatus) {
        if (rawStatus == null) {
            return HttpStatus.NOT_FOUND;
        }
        int code;
        if (rawStatus instanceof Integer number) {
            code = number;
        } else {
            try {
                code = Integer.parseInt(rawStatus.toString());
            } catch (NumberFormatException _) {
                return HttpStatus.INTERNAL_SERVER_ERROR;
            }
        }
        HttpStatus resolved = HttpStatus.resolve(code);
        return resolved != null ? resolved : HttpStatus.INTERNAL_SERVER_ERROR;
    }
}
