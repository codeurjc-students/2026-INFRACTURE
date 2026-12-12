package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "APP_ROLE=http",
        "APP_MODE=STATELESS",
        "COMPONENT_NAME=limited-api",
        "RESPONSE_DELAY_MS=120",
        "RESPONSE_JITTER_MS=20",
        "MAX_CONCURRENT_REQUESTS=1",
        "ERROR_RATE_PERCENT=50" })
@AutoConfigureMockMvc
@AutoConfigureMetrics
class HttpRequestControlTests {

    @Autowired
    private MockMvc mvc;

    @Test
    void rejectsExcessConcurrencyWith503AndCountsRejectedWhileKeepingHealthResponsive() throws Exception {
        String before = scrape();
        double rejectedBefore = PrometheusText.counter(before, "infracture_requests_rejected_total").orElseThrow();

        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Callable<Integer> request = () -> mvc.perform(get("/")).andReturn().getResponse().getStatus();
            Future<Integer> first = executor.submit(request);
            Thread.sleep(30);
            Future<Integer> second = executor.submit(request);

            // /health must answer while the only slot is taken.
            mvc.perform(get("/health")).andExpect(status().isOk());

            int status1 = first.get();
            int status2 = second.get();
            assertThat(new int[] { status1, status2 }).contains(503);
        }

        String after = scrape();
        assertThat(PrometheusText.counter(after, "infracture_requests_rejected_total").orElseThrow())
                .isGreaterThanOrEqualTo(rejectedBefore + 1.0);
    }

    @Test
    void injectsDeterministicErrorRateWithoutTouchingHealth() throws Exception {
        int successes = 0;
        int failures = 0;
        for (int i = 0; i < 4; i++) {
            int status = mvc.perform(get("/")).andReturn().getResponse().getStatus();
            if (status == 200) {
                successes++;
            } else if (status == 500) {
                failures++;
            }
        }
        assertThat(successes).isEqualTo(2);
        assertThat(failures).isEqualTo(2);
        mvc.perform(get("/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void distributesDeterministicErrorsExactlyAcross100Requests() {
        for (int rate : new int[] { 0, 1, 10, 25, 33, 50, 75, 99, 100 }) {
            int failures = 0;
            for (long seq = 0; seq < 100; seq++) {
                if (ResponseDelay.shouldInjectError(seq, rate)) {
                    failures++;
                }
            }
            assertThat(failures).as("rate=%d%%", rate).isEqualTo(rate);
        }
    }

    @Test
    void failsFastOnInvalidHttpControlParameters() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        assertThatIllegalStateException().isThrownBy(() -> new ResponseDelay(-1, 0, 20, 0, registry));
        assertThatIllegalStateException().isThrownBy(() -> new ResponseDelay(0, -1, 20, 0, registry));
        assertThatIllegalStateException().isThrownBy(() -> new ResponseDelay(0, 0, 0, 0, registry));
        assertThatIllegalStateException().isThrownBy(() -> new ResponseDelay(0, 0, 20, -1, registry));
        assertThatIllegalStateException().isThrownBy(() -> new ResponseDelay(0, 0, 20, 101, registry));
    }

    private String scrape() throws Exception {
        return mvc.perform(get("/metrics")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }
}
