package es.codeurjc.infracture.execution.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class FaultActionTests {

    private static final Instant T0 = Instant.parse("2026-12-01T10:00:00Z");
    private static final String KEY = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";

    @Test
    void movesThroughPendingActiveRevertingAndEnded() {
        FaultAction fault = FaultAction.request(10L, FaultTargetKind.COMPONENT, KEY, FaultKind.STOP, 1L, T0);
        assertThat(fault.getStatus()).isEqualTo(FaultStatus.PENDING);
        assertThat(fault.getStatus().isOpen()).isTrue();
        assertThat(fault.getStartedAt()).isNull();
        assertThat(fault.getEndedAt()).isNull();

        fault.markActive(T0.plusSeconds(1));
        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ACTIVE);
        assertThat(fault.getStartedAt()).isEqualTo(T0.plusSeconds(1));

        fault.requestEnd();
        assertThat(fault.getStatus()).isEqualTo(FaultStatus.REVERTING);

        fault.markEnded(T0.plusSeconds(5));
        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(fault.getStatus().isOpen()).isFalse();
        assertThat(fault.getEndedAt()).isEqualTo(T0.plusSeconds(5));
    }

    @Test
    void endsAPendingFaultWithoutRecordingStartedAt() {
        FaultAction fault = FaultAction.request(10L, FaultTargetKind.COMPONENT, KEY, FaultKind.STOP, 1L, T0);

        fault.markEnded(T0.plusSeconds(2));

        assertThat(fault.getStatus()).isEqualTo(FaultStatus.ENDED);
        assertThat(fault.getStartedAt()).isNull();
        assertThat(fault.getEndedAt()).isEqualTo(T0.plusSeconds(2));
    }

    @Test
    void recordsFailureReasonShortenedToLimitWhenApplyOrRevertFails() {
        FaultAction pending = FaultAction.request(10L, FaultTargetKind.COMPONENT, KEY, FaultKind.STOP, 1L, T0);
        pending.markFailed("x".repeat(1200), T0.plusSeconds(1));
        assertThat(pending.getStatus()).isEqualTo(FaultStatus.FAILED);
        assertThat(pending.getStartedAt()).isNull();
        assertThat(pending.getFailureReason()).hasSize(1000);

        FaultAction reverting = FaultAction.request(10L, FaultTargetKind.COMPONENT, KEY, FaultKind.STOP, 1L, T0);
        reverting.markActive(T0.plusSeconds(1));
        reverting.requestEnd();
        reverting.markFailed("   ", T0.plusSeconds(4));
        assertThat(reverting.getStatus()).isEqualTo(FaultStatus.FAILED);
        assertThat(reverting.getStartedAt()).isEqualTo(T0.plusSeconds(1));
        assertThat(reverting.getFailureReason()).isEqualTo("Docker failed while applying the fault");
    }

    @Test
    void rejectsInvalidTransitions() {
        FaultAction fault = FaultAction.request(10L, FaultTargetKind.COMPONENT, KEY, FaultKind.STOP, 1L, T0);
        assertThatThrownBy(fault::requestEnd).isInstanceOf(IllegalStateException.class);

        fault.markActive(T0.plusSeconds(1));
        assertThatThrownBy(() -> fault.markActive(T0.plusSeconds(2))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> fault.markFailed("boom", T0.plusSeconds(2))).isInstanceOf(IllegalStateException.class);

        fault.markEnded(T0.plusSeconds(3));
        assertThatThrownBy(() -> fault.markEnded(T0.plusSeconds(4))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> fault.markFailed("boom", T0.plusSeconds(4))).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void tracksAndClearsRecoveryWindowAndEndsCompletedOnStop() {
        Execution execution = runningExecution();

        execution.openRecoveryWindow(T0.plusSeconds(10), Duration.ofSeconds(60));
        assertThat(execution.getRecoveryDeadlineAt()).isEqualTo(T0.plusSeconds(70));
        assertThat(execution.recoverySecondsLeft(T0.plusSeconds(25))).isEqualTo(45L);
        assertThat(execution.isRecoveryExpired(T0.plusSeconds(69))).isFalse();
        assertThat(execution.isRecoveryExpired(T0.plusSeconds(70))).isTrue();

        execution.requestStop();
        assertThat(execution.recoverySecondsLeft(T0.plusSeconds(25))).isNull();
        // Opening the window while RUNNING even after Stop keeps the final tick protected before STOPPING.
        execution.openRecoveryWindow(T0.plusSeconds(30), Duration.ofSeconds(60));
        assertThat(execution.getRecoveryDeadlineAt()).isEqualTo(T0.plusSeconds(90));

        execution.beginStopping();
        assertThat(execution.getRecoveryDeadlineAt()).isNull();

        execution.release();
        assertThat(execution.getOutcome()).isEqualTo(Outcome.COMPLETED);
    }

    private static Execution runningExecution() {
        ComponentTemplate http = new ComponentTemplate("http-service", "HTTP Service", ComponentType.HTTP_SERVICE,
                true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)));
        Scenario scenario = new Scenario(new Project(
                new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER), "Lab", null), "Run", null);
        scenario.replaceGraph(1, List.of(new ComponentDraft(UUID.fromString(KEY), "http-service", "orders-api", 0, 0,
                new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))), List.of(), null,
                Map.of("http-service", http));
        Execution execution = new Execution(scenario, Map.of(ComponentType.HTTP_SERVICE, 1), null);
        execution.startStarting();
        execution.markRunning(T0, Duration.ofMinutes(30));
        return execution;
    }
}
