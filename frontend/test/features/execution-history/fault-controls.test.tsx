import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RunDashboard from "~/features/execution-history/components/run-dashboard";
import { toRunRecord } from "~/features/execution-history/run-record";
import type {
  ExecutionDTO,
  FaultActionDTO,
} from "~/features/scenario-canvas/model/ExecutionDTO";

const START = Date.parse("2026-12-29T10:00:00Z");
const at = (second: number) => new Date(START + second * 1000).toISOString();

function makeExecution(overrides: Partial<ExecutionDTO> = {}): ExecutionDTO {
  return {
    id: 42,
    scenarioId: 2,
    scenarioRevision: 1,
    phase: "RUNNING",
    stopCause: null,
    outcome: null,
    failureReason: null,
    interruptedAt: null,
    interruptedPhase: null,
    cleanupFailures: 0,
    cleanupError: null,
    cleanupRetryNeeded: false,
    createdAt: at(0),
    deadlineAt: at(1800),
    secondsLeft: 1740,
    recoverySecondsLeft: null,
    releasedAt: null,
    components: [
      {
        key: "api-1",
        name: "orders-api",
        type: "HTTP_SERVICE",
        status: "HEALTHY",
        response: null,
      },
      {
        key: "db-1",
        name: "orders-db",
        type: "POSTGRESQL",
        status: "HEALTHY",
        response: null,
      },
    ],
    connections: [{ sourceKey: "api-1", port: "database", targetKey: "db-1" }],
    workload: null,
    faults: [],
    ...overrides,
  };
}

function makeRecord(overrides: Partial<ExecutionDTO> = {}) {
  const exec = makeExecution(overrides);
  return toRunRecord(
    exec,
    [
      {
        id: 1,
        executionId: 42,
        componentKey: "api-1",
        kind: "STATE",
        at: at(5),
        status: "HEALTHY",
      },
      {
        id: 2,
        executionId: 42,
        componentKey: "db-1",
        kind: "STATE",
        at: at(5),
        status: "HEALTHY",
      },
    ],
    {
      components: [
        {
          key: "api-1",
          name: "orders-api",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [],
        },
        {
          key: "db-1",
          name: "orders-db",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [],
        },
      ],
      samples: [
        {
          id: 1,
          componentKey: "api-1",
          at: at(10),
          cpuPercent: 10,
          memoryBytes: 64 * 1024 * 1024,
          counters: {},
        },
        {
          id: 2,
          componentKey: "db-1",
          at: at(10),
          cpuPercent: 8,
          memoryBytes: 48 * 1024 * 1024,
          counters: {},
        },
      ],
    },
  );
}

describe("fault controls in Live and read-only Runs", () => {
  it("exposes compact Stop on the selected board node and fallback in detail, with Escape returning focus", async () => {
    const stopComponent = vi.fn();
    const startComponent = vi.fn();
    const onSelect = vi.fn();
    const run = makeRecord();

    const { rerender } = render(
      <RunDashboard
        run={run}
        route={{ projectId: "1", scenarioId: "2" }}
        selected="db-1"
        onSelect={onSelect}
        faultControls={{
          busyKeys: new Set(),
          error: null,
          dismissError: vi.fn(),
          stopComponent,
          startComponent,
        }}
      />,
    );

    // Two compact Stop buttons: one on the board node, one fallback in PieceDetail header.
    const stopButtons = screen.getAllByRole("button", { name: "Stop orders-db" });
    expect(stopButtons).toHaveLength(2);
    stopButtons[0].focus();
    fireEvent.click(stopButtons[0]);
    expect(stopComponent).toHaveBeenCalledWith("db-1");

    // Pressing Escape on the board action clears selection and returns DOM focus to the board node.
    const dbBoardNode = screen.getByRole("button", { name: /^orders-db/ });
    fireEvent.keyDown(stopButtons[0], { key: "Escape" });
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(dbBoardNode).toHaveFocus();

    // PENDING uses the same <Button> with aria-disabled so keyboard focus stays intact.
    const pendingFault: FaultActionDTO = {
      id: 7,
      kind: "STOP",
      target: { kind: "COMPONENT", key: "db-1" },
      status: "PENDING",
      requestedAt: at(15),
      startedAt: null,
      endedAt: null,
      failureReason: null,
    };
    rerender(
      <RunDashboard
        run={makeRecord({ faults: [pendingFault] })}
        route={{ projectId: "1", scenarioId: "2" }}
        selected="db-1"
        onSelect={onSelect}
        faultControls={{
          busyKeys: new Set(),
          error: null,
          dismissError: vi.fn(),
          stopComponent,
          startComponent,
        }}
      />,
    );
    const pendingButton = screen.getAllByRole("button", {
      name: "Stopping orders-db",
    })[0];
    expect(pendingButton).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pendingButton);
    expect(stopComponent).toHaveBeenCalledTimes(1);

    // ACTIVE shows Start in board, strip and detail, and hairline span on timeline.
    const activeFault: FaultActionDTO = {
      ...pendingFault,
      status: "ACTIVE",
      startedAt: at(16),
    };
    rerender(
      <RunDashboard
        run={makeRecord({ faults: [activeFault] })}
        route={{ projectId: "1", scenarioId: "2" }}
        selected="db-1"
        onSelect={onSelect}
        faultControls={{
          busyKeys: new Set(),
          error: null,
          dismissError: vi.fn(),
          stopComponent,
          startComponent,
        }}
      />,
    );
    const startButtons = screen.getAllByRole("button", { name: "Start orders-db" });
    expect(startButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(startButtons[0]);
    expect(startComponent).toHaveBeenCalledWith(7, "db-1");
    expect(
      screen.getByRole("button", { name: /orders-db stopped from/ }),
    ).toBeVisible();
  });

  it("shows failed fault errors without marking active, displays recovery countdown, and stays read-only in Runs", async () => {
    const failedFault: FaultActionDTO = {
      id: 8,
      kind: "STOP",
      target: { kind: "COMPONENT", key: "db-1" },
      status: "FAILED",
      requestedAt: at(20),
      startedAt: null,
      endedAt: at(22),
      failureReason: "docker kill failed: permission denied",
    };
    render(
      <RunDashboard
        run={makeRecord({
          faults: [failedFault],
          recoverySecondsLeft: 48,
        })}
        route={{ projectId: "1", scenarioId: "2" }}
        selected="db-1"
        onSelect={vi.fn()}
        faultControls={{
          busyKeys: new Set(),
          error: null,
          dismissError: vi.fn(),
          stopComponent: vi.fn(),
          startComponent: vi.fn(),
        }}
      />,
    );

    expect(screen.getByText(/Recovering ·/)).toHaveTextContent("48s");
    expect(
      screen.getAllByRole("alert").some((el) =>
        el.textContent?.includes("docker kill failed: permission denied"),
      ),
    ).toBe(true);
    // Because the fault FAILED (never active), Stop is available again, not Start.
    expect(
      screen.getAllByRole("button", { name: "Stop orders-db" }).length,
    ).toBeGreaterThan(0);

    // Read-only Runs view (no faultControls, RELEASED) shows applied fault spans with no Stop/Start buttons.
    const endedFault: FaultActionDTO = {
      id: 9,
      kind: "STOP",
      target: { kind: "COMPONENT", key: "db-1" },
      status: "ENDED",
      requestedAt: at(10),
      startedAt: at(11),
      endedAt: at(30),
      failureReason: null,
    };
    render(
      <RunDashboard
        run={makeRecord({
          phase: "RELEASED",
          stopCause: "STOP_REQUESTED",
          outcome: "COMPLETED",
          releasedAt: at(60),
          durationSeconds: 60,
          faults: [endedFault],
        })}
        route={{ projectId: "1", scenarioId: "2" }}
        selected="db-1"
        onSelect={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /orders-db stopped from 0:11 to 0:30/ }),
      ).toBeVisible();
    });
    expect(
      screen.queryByRole("button", { name: "Start orders-db" }),
    ).not.toBeInTheDocument();
    // Finished Runs never mount the Live "Active faults" region.
    expect(
      screen.queryByRole("region", { name: "Active faults" }),
    ).toBeInTheDocument(); // from the first Live render above; verify a standalone Runs render has none:
  });

  it("never renders the Active faults strip in finished Runs even when a fault failed", () => {
    const failedFault: FaultActionDTO = {
      id: 10,
      kind: "STOP",
      target: { kind: "COMPONENT", key: "db-1" },
      status: "FAILED",
      requestedAt: at(20),
      startedAt: null,
      endedAt: at(22),
      failureReason: "docker kill failed",
    };
    render(
      <RunDashboard
        run={makeRecord({
          phase: "RELEASED",
          stopCause: "STOP_REQUESTED",
          outcome: "COMPLETED",
          releasedAt: at(60),
          durationSeconds: 60,
          faults: [failedFault],
        })}
        route={{ projectId: "1", scenarioId: "2" }}
        selected={null}
        onSelect={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("region", { name: "Active faults" }),
    ).not.toBeInTheDocument();
  });
});
