package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.shared.ReviewLoop;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
@ConditionalOnProperty(name = "infracture.execution.reconciler.enabled", havingValue = "true", matchIfMissing = true)
class ExecutionReconcilerLoop implements SmartLifecycle {

    private static final Duration STOP_TIMEOUT = Duration.ofSeconds(5);

    private final ReviewLoop loop;

    ExecutionReconcilerLoop(ExecutionReconciler reconciler,
            @Value("${infracture.execution.reconcile-interval:2s}") Duration activeInterval) {
        this.loop = new ReviewLoop("execution-reconciler", reconciler::reconcile, activeInterval, STOP_TIMEOUT);
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    void onExecutionWork(ExecutionWorkEvent event) {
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
