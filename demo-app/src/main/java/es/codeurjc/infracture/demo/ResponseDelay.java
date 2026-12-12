package es.codeurjc.infracture.demo;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

// Never applies to /health or /metrics, so a saturated or failing service still counts as healthy.
@Configuration
@ConditionalOnProperty(name = "APP_ROLE", havingValue = "http")
public class ResponseDelay implements WebMvcConfigurer {

    private static final String PERMIT_ATTRIBUTE = ResponseDelay.class.getName() + ".PERMIT";

    private final int responseDelayMs;
    private final int responseJitterMs;
    private final int errorRatePercent;
    private final Semaphore concurrency;
    private final Counter rejected;
    private final AtomicLong admittedSequence = new AtomicLong();

    public ResponseDelay(
            @Value("${RESPONSE_DELAY_MS:0}") int responseDelayMs,
            @Value("${RESPONSE_JITTER_MS:0}") int responseJitterMs,
            @Value("${MAX_CONCURRENT_REQUESTS:20}") int maxConcurrentRequests,
            @Value("${ERROR_RATE_PERCENT:0}") int errorRatePercent,
            MeterRegistry registry) {
        if (responseDelayMs < 0) {
            throw new IllegalStateException("RESPONSE_DELAY_MS must not be negative");
        }
        if (responseJitterMs < 0) {
            throw new IllegalStateException("RESPONSE_JITTER_MS must not be negative");
        }
        if (maxConcurrentRequests < 1) {
            throw new IllegalStateException("MAX_CONCURRENT_REQUESTS must be at least 1");
        }
        if (errorRatePercent < 0 || errorRatePercent > 100) {
            throw new IllegalStateException("ERROR_RATE_PERCENT must be between 0 and 100");
        }
        this.responseDelayMs = responseDelayMs;
        this.responseJitterMs = responseJitterMs;
        this.errorRatePercent = errorRatePercent;
        this.concurrency = new Semaphore(maxConcurrentRequests);
        this.rejected = Counter.builder("infracture.requests.rejected").register(registry);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
                    throws InterruptedException {
                if (!concurrency.tryAcquire()) {
                    rejected.increment();
                    ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.SERVICE_UNAVAILABLE,
                            "Service reached its maximum concurrent requests limit");
                    throw new ErrorResponseException(HttpStatus.SERVICE_UNAVAILABLE, problem, null);
                }
                request.setAttribute(PERMIT_ATTRIBUTE, Boolean.TRUE);
                try {
                    long delayMs = responseDelayMs;
                    if (responseJitterMs > 0) {
                        delayMs += ThreadLocalRandom.current().nextInt(responseJitterMs + 1);
                    }
                    if (delayMs > 0) {
                        Thread.sleep(delayMs);
                    }
                    if (shouldInjectError(admittedSequence.getAndIncrement(), errorRatePercent)) {
                        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR,
                                "Simulated server error");
                        throw new ErrorResponseException(HttpStatus.INTERNAL_SERVER_ERROR, problem, null);
                    }
                    return true;
                } catch (InterruptedException | RuntimeException | Error ex) {
                    releasePermit(request);
                    throw ex;
                }
            }

            @Override
            public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler,
                    Exception ex) {
                releasePermit(request);
            }
        }).addPathPatterns("/", "/items", "/items/**", "/tasks");
    }

    private void releasePermit(HttpServletRequest request) {
        if (Boolean.TRUE.equals(request.getAttribute(PERMIT_ATTRIBUTE))) {
            request.removeAttribute(PERMIT_ATTRIBUTE);
            concurrency.release();
        }
    }

    // Fails exactly errorRatePercent of every 100 requests, evenly spread.
    static boolean shouldInjectError(long sequence, int errorRatePercent) {
        if (errorRatePercent <= 0) {
            return false;
        }
        if (errorRatePercent >= 100) {
            return true;
        }
        long slot = Math.floorMod(sequence, 100L);
        return ((slot + 1) * errorRatePercent) / 100 > (slot * errorRatePercent) / 100;
    }
}
