import "../../react-flow-mocks";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RunDashboard from "~/features/execution-history/components/run-dashboard";
import { failedFaults } from "~/features/execution-history/run-faults";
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
      {
        id: 3,
        executionId: 42,
        componentKey: null,
        kind: "EVENT",
        type: "PHASE",
        phase: "RUNNING",
        at: at(5),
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

const fault = (overrides: Partial<FaultActionDTO> = {}): FaultActionDTO => ({
  id: 7,
  kind: "STOP",
  target: { kind: "COMPONENT", key: "db-1" },
  status: "PENDING",
  requestedAt: at(15),
  startedAt: null,
  endedAt: null,
  failureReason: null,
  ...overrides,
});

const controls = {
  busyKeys: new Set<string>(),
  error: null,
  dismissError: vi.fn(),
  stopComponent: vi.fn(),
  startComponent: vi.fn(),
};
const released: Partial<ExecutionDTO> = {
  phase: "RELEASED",
  stopCause: "STOP_REQUESTED",
  outcome: "COMPLETED",
  releasedAt: at(60),
  durationSeconds: 60,
};

const dashboard = (
  overrides: Partial<ExecutionDTO>,
  props: Partial<ComponentProps<typeof RunDashboard>> = {},
) => (
  <RunDashboard
    run={makeRecord(overrides)}
    route={{ projectId: "1", scenarioId: "2" }}
    selected="db-1"
    onSelect={vi.fn()}
    faultControls={controls}
    {...props}
  />
);
// The one on the board. The other one is in the deck, for boards with small machines.
const button = (name: string) => screen.getAllByRole("button", { name })[0];
const piece = () => screen.getByRole("button", { name: /^orders-db/ });

describe("fault controls", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stops the chosen component from its own frame, and Escape goes back to it", () => {
    const onSelect = vi.fn();
    render(dashboard({}, { onSelect }));

    fireEvent.click(button("Stop orders-db"));
    expect(controls.stopComponent).toHaveBeenCalledWith("db-1");

    button("Stop orders-db").focus();
    fireEvent.keyDown(button("Stop orders-db"), { key: "Escape" });
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(piece()).toHaveFocus();
  });

  it("keeps the button in its place while Docker stops it", () => {
    render(dashboard({ faults: [fault()] }));
    const stopping = button("Stopping orders-db");
    expect(stopping).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(stopping);
    expect(controls.stopComponent).not.toHaveBeenCalled();
    expect(piece()).toHaveTextContent("Stopping…");
  });

  it("starts it again from its frame, also when nothing is chosen", () => {
    const faults = [fault({ status: "ACTIVE", startedAt: at(8) })];
    const { rerender } = render(dashboard({ faults }));
    expect(piece()).toHaveTextContent("Stopped");
    expect(screen.getByText("You stopped orders-db")).toBeVisible();
    fireEvent.click(button("Start orders-db"));
    expect(controls.startComponent).toHaveBeenCalledWith(7, "db-1");

    rerender(dashboard({ faults }, { selected: null }));
    fireEvent.click(screen.getByRole("button", { name: "Start orders-db" }));
    expect(controls.startComponent).toHaveBeenCalledTimes(2);

    rerender(
      dashboard({
        faults: [fault({ status: "REVERTING", startedAt: at(8) })],
      }),
    );
    expect(piece()).toHaveTextContent("Starting");
    expect(button("Starting orders-db")).toHaveAttribute("aria-disabled");
  });

  it("tells for a while why a component could not be stopped, and lets try again", () => {
    const failed = fault({
      status: "FAILED",
      endedAt: at(9),
      failureReason: "Docker did not answer",
    });
    const run = makeRecord({ faults: [failed] });
    expect(failedFaults(run)).toEqual([
      {
        id: 7,
        title: "orders-db could not be stopped",
        reason: "Docker did not answer",
      },
    ]);
    expect(failedFaults({ ...run, length: 60 })).toEqual([]);
    render(dashboard({ faults: [failed] }));
    expect(button("Stop orders-db")).toBeVisible();
  });

  it("keeps the fault in the finished run, with its place on the chart and nothing to press", () => {
    render(
      dashboard(
        {
          ...released,
          faults: [
            fault({ status: "ENDED", startedAt: at(11), endedAt: at(30) }),
          ],
        },
        { faultControls: undefined },
      ),
    );
    fireEvent.click(
      within(screen.getByRole("region", { name: "Along the run" })).getByRole(
        "button",
        { name: "You stopped orders-db" },
      ),
    );
    expect(piece()).toHaveTextContent("Stopped");
    expect(
      screen.queryByRole("button", { name: /^(Stop|Start) orders-db/ }),
    ).not.toBeInTheDocument();
  });
});
