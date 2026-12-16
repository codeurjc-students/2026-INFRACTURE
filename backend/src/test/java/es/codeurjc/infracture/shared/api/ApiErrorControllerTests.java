package es.codeurjc.infracture.shared.api;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.RequestDispatcher;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

class ApiErrorControllerTests {

    private final ApiErrorController controller = new ApiErrorController();

    @Test
    void returnsNotFoundWhenDirectErrorRequestCarriesNoStatusAttribute() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/error");

        ResponseEntity<ProblemDetail> response = controller.handleError(request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().getDetail()).isEqualTo("Not Found");
    }

    @Test
    void hidesInternalDetailsForServerErrorsAndPreservesReasonPhraseForClientErrors() {
        MockHttpServletRequest serverError = new MockHttpServletRequest("GET", "/error");
        serverError.setAttribute(RequestDispatcher.ERROR_STATUS_CODE, 503);
        ResponseEntity<ProblemDetail> serverResponse = controller.handleError(serverError);

        assertThat(serverResponse.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(serverResponse.getBody()).isNotNull();
        assertThat(serverResponse.getBody().getDetail()).isEqualTo("An unexpected error occurred.");

        MockHttpServletRequest clientError = new MockHttpServletRequest("POST", "/error");
        clientError.setAttribute(RequestDispatcher.ERROR_STATUS_CODE, 405);
        ResponseEntity<ProblemDetail> clientResponse = controller.handleError(clientError);

        assertThat(clientResponse.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
        assertThat(clientResponse.getBody()).isNotNull();
        assertThat(clientResponse.getBody().getDetail()).isEqualTo("Method Not Allowed");
    }

    @Test
    void fallsBackToInternalServerErrorForMalformedOrUnknownStatusCodes() {
        assertThat(ApiErrorController.resolveStatus("not-a-number")).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(ApiErrorController.resolveStatus(999)).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(ApiErrorController.resolveStatus("400")).isEqualTo(HttpStatus.BAD_REQUEST);
    }
}
