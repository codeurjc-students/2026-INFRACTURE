package es.codeurjc.infracture.shared;

import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class ReviewLoop {

    private static final Logger log = LoggerFactory.getLogger(ReviewLoop.class);

    private final String name;
    private final Supplier<Duration> review;
    private final Duration errorRetryDelay;
    private final Duration stopTimeout;
    private final ReentrantLock lock = new ReentrantLock();
    private final Condition wakeCondition = lock.newCondition();

    private boolean running;
    private boolean pending;
    private Thread worker;

    public ReviewLoop(String name, Supplier<Duration> review, Duration errorRetryDelay, Duration stopTimeout) {
        this.name = Objects.requireNonNull(name, "name must not be null");
        this.review = Objects.requireNonNull(review, "review must not be null");
        this.errorRetryDelay = requirePositive(errorRetryDelay, "errorRetryDelay");
        this.stopTimeout = requirePositive(stopTimeout, "stopTimeout");
    }

    public static Duration requirePositive(Duration duration, String label) {
        if (duration == null || duration.isZero() || duration.isNegative()) {
            throw new IllegalArgumentException(label + " must be positive");
        }
        return duration;
    }

    public void start() {
        lock.lock();
        try {
            if (running) {
                return;
            }
            running = true;
            pending = true;
            wakeCondition.signalAll();
            if (worker == null) {
                worker = Thread.ofVirtual().name(name).start(this::run);
            }
        } finally {
            lock.unlock();
        }
    }

    public void wake() {
        lock.lock();
        try {
            pending = true;
            wakeCondition.signalAll();
        } finally {
            lock.unlock();
        }
    }

    // Avoid interrupting the virtual thread so in-flight commits and Docker calls are not aborted.
    public void stop() {
        Thread current;
        lock.lock();
        try {
            running = false;
            wakeCondition.signalAll();
            current = worker;
        } finally {
            lock.unlock();
        }
        if (current != null) {
            try {
                current.join(stopTimeout);
            } catch (InterruptedException _) {
                Thread.currentThread().interrupt();
            }
        }
    }

    public boolean isRunning() {
        lock.lock();
        try {
            return running;
        } finally {
            lock.unlock();
        }
    }

    private void run() {
        while (true) {
            lock.lock();
            try {
                if (!running) {
                    worker = null;
                    return;
                }
                pending = false;
            } finally {
                lock.unlock();
            }
            Duration next = executeReview();
            if (!awaitNext(next)) {
                return;
            }
        }
    }

    private Duration executeReview() {
        try {
            Duration next = review.get();
            if (next == null || next.isZero() || next.isNegative()) {
                log.warn("Review loop {} returned invalid wait {}; retrying in {}", name, next, errorRetryDelay);
                return errorRetryDelay;
            }
            return next;
        } catch (Throwable error) {
            log.error("Review loop {} failed; retrying in {}", name, errorRetryDelay, error);
            return errorRetryDelay;
        }
    }

    private boolean awaitNext(Duration wait) {
        long remaining = wait.toNanos();
        lock.lock();
        try {
            while (running && !pending && remaining > 0) {
                try {
                    remaining = wakeCondition.awaitNanos(remaining);
                } catch (InterruptedException _) {
                    Thread.currentThread().interrupt();
                    worker = null;
                    return false;
                }
            }
            if (!running) {
                worker = null;
                return false;
            }
            return true;
        } finally {
            lock.unlock();
        }
    }
}
