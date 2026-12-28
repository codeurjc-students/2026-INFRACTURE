package es.codeurjc.infracture.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class ReviewLoopTests {

    @Test
    void rejectsNonPositiveErrorRetryDelayAndStopTimeout() {
        assertThatThrownBy(() -> new ReviewLoop("bad", () -> Duration.ofSeconds(1), Duration.ZERO,
                Duration.ofSeconds(1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReviewLoop("bad", () -> Duration.ofSeconds(1), Duration.ofMillis(-1),
                Duration.ofSeconds(1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReviewLoop("bad", () -> Duration.ofSeconds(1), Duration.ofSeconds(1),
                Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void runsImmediatelyOnStartAndWakesPromptlyWhileSleeping() throws Exception {
        CountDownLatch firstTick = new CountDownLatch(1);
        CountDownLatch secondTick = new CountDownLatch(2);
        ReviewLoop loop = new ReviewLoop("test-wake", () -> {
            firstTick.countDown();
            secondTick.countDown();
            return Duration.ofSeconds(60);
        }, Duration.ofMillis(50), Duration.ofSeconds(2));

        loop.start();
        try {
            assertThat(firstTick.await(2, TimeUnit.SECONDS)).isTrue();
            loop.wake();
            assertThat(secondTick.await(2, TimeUnit.SECONDS)).isTrue();
        } finally {
            loop.stop();
        }
        assertThat(loop.isRunning()).isFalse();
    }

    @Test
    void coalescesMultipleWakesDuringATickIntoExactlyOneFollowUpTick() throws Exception {
        CountDownLatch enteredFirst = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        CountDownLatch finishedSecond = new CountDownLatch(2);
        AtomicInteger calls = new AtomicInteger();

        ReviewLoop loop = new ReviewLoop("test-coalesce", () -> {
            int count = calls.incrementAndGet();
            if (count == 1) {
                enteredFirst.countDown();
                try {
                    releaseFirst.await(2, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            finishedSecond.countDown();
            return Duration.ofSeconds(60);
        }, Duration.ofMillis(50), Duration.ofSeconds(2));

        loop.start();
        try {
            assertThat(enteredFirst.await(2, TimeUnit.SECONDS)).isTrue();
            loop.wake();
            loop.wake();
            loop.wake();
            releaseFirst.countDown();

            assertThat(finishedSecond.await(2, TimeUnit.SECONDS)).isTrue();
            Thread.sleep(150);
            assertThat(calls.get()).isEqualTo(2);
        } finally {
            loop.stop();
        }
    }

    @Test
    void catchesErrorsAndInvalidReturnValuesAndRetriesAfterErrorDelay() throws Exception {
        CountDownLatch thirdTick = new CountDownLatch(3);
        AtomicInteger calls = new AtomicInteger();

        ReviewLoop loop = new ReviewLoop("test-error", () -> {
            int count = calls.incrementAndGet();
            thirdTick.countDown();
            if (count == 1) {
                throw new RuntimeException("transient boom");
            }
            if (count == 2) {
                return Duration.ZERO;
            }
            return Duration.ofSeconds(60);
        }, Duration.ofMillis(40), Duration.ofSeconds(2));

        loop.start();
        try {
            assertThat(thirdTick.await(2, TimeUnit.SECONDS)).isTrue();
            assertThat(calls.get()).isGreaterThanOrEqualTo(3);
        } finally {
            loop.stop();
        }
    }

    @Test
    void stopsWithoutInterruptingAnInFlightTickAndAllowsSafeRestartWhileOldWorkerFinishes() throws Exception {
        CountDownLatch enteredFirst = new CountDownLatch(1);
        CountDownLatch allowFirstFinish = new CountDownLatch(1);
        CountDownLatch secondStarted = new CountDownLatch(1);
        AtomicBoolean interruptedDuringFirst = new AtomicBoolean();
        AtomicInteger concurrent = new AtomicInteger();
        AtomicInteger maxConcurrent = new AtomicInteger();
        AtomicInteger calls = new AtomicInteger();

        ReviewLoop loop = new ReviewLoop("test-restart", () -> {
            int now = concurrent.incrementAndGet();
            maxConcurrent.accumulateAndGet(now, Math::max);
            try {
                int count = calls.incrementAndGet();
                if (count == 1) {
                    enteredFirst.countDown();
                    try {
                        allowFirstFinish.await(2, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        interruptedDuringFirst.set(true);
                        Thread.currentThread().interrupt();
                    }
                } else if (count == 2) {
                    secondStarted.countDown();
                }
                return Duration.ofSeconds(60);
            } finally {
                concurrent.decrementAndGet();
            }
        }, Duration.ofMillis(50), Duration.ofMillis(80));

        loop.start();
        assertThat(enteredFirst.await(2, TimeUnit.SECONDS)).isTrue();
        loop.stop();
        assertThat(loop.isRunning()).isFalse();
        assertThat(interruptedDuringFirst.get()).isFalse();

        loop.start();
        allowFirstFinish.countDown();
        try {
            assertThat(secondStarted.await(2, TimeUnit.SECONDS)).isTrue();
            assertThat(maxConcurrent.get()).isEqualTo(1);
            assertThat(interruptedDuringFirst.get()).isFalse();
        } finally {
            loop.stop();
        }
    }
}
