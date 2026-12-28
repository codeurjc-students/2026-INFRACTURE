package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import es.codeurjc.infracture.shared.DeletionWorkEvent;
import es.codeurjc.infracture.shared.ReviewLoop;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
@ConditionalOnProperty(name = "infracture.execution.reconciler.enabled", havingValue = "true", matchIfMissing = true)
class DeletionReviewLoop implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(DeletionReviewLoop.class);
    private static final Duration STOP_TIMEOUT = Duration.ofSeconds(5);

    private final DeletionService deletionService;
    private final AccountDeletionService accountDeletionService;
    private final Duration activeInterval;
    private final Duration idleInterval;
    private final ReviewLoop loop;

    DeletionReviewLoop(DeletionService deletionService, AccountDeletionService accountDeletionService,
            @Value("${infracture.deletion.review-interval:2s}") Duration activeInterval,
            @Value("${infracture.deletion.idle-review-interval:5m}") Duration idleInterval) {
        this.deletionService = deletionService;
        this.accountDeletionService = accountDeletionService;
        this.activeInterval = ReviewLoop.requirePositive(activeInterval, "deletion.review-interval");
        this.idleInterval = ReviewLoop.requirePositive(idleInterval, "deletion.idle-review-interval");
        this.loop = new ReviewLoop("deletion-review", this::review, this.activeInterval, STOP_TIMEOUT);
    }

    // Projects run before accounts so an account whose last project is removed finishes in the same tick.
    Duration review() {
        boolean actionable = false;
        try {
            actionable |= deletionService.completePending();
        } catch (Throwable error) {
            log.error("Project and scenario deletion pass failed; retrying in {}", activeInterval, error);
            actionable = true;
        }
        try {
            actionable |= accountDeletionService.completePending();
        } catch (Throwable error) {
            log.error("Account deletion pass failed; retrying in {}", activeInterval, error);
            actionable = true;
        }
        return actionable ? activeInterval : idleInterval;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    void onDeletionWork(DeletionWorkEvent event) {
        loop.wake();
    }

    @Override
    public void start() {
        loop.start();
    }

    @Override
    public void stop() {
        loop.stop();
    }

    @Override
    public boolean isRunning() {
        return loop.isRunning();
    }
}
