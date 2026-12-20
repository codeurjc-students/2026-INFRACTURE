import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MachineStage,
  runStages,
  svgElement,
  type MachineState,
} from "~/features/landing/machine-stage";
import { MACHINES } from "~/features/landing/machines";
import {
  installLandingMocks,
  installSvgMocks,
  IntersectionObserverMock,
} from "../../landing-mocks";

const TYPES = Object.keys(MACHINES);

function mount(type: string, reduceMotion = false) {
  const card = document.createElement("li");
  const svg = svgElement("svg");
  card.append(svg);
  const states: MachineState[] = [];
  card.dataset.state = "healthy";
  const stage = new MachineStage(
    card,
    svg,
    MACHINES[type](),
    (state) => {
      card.dataset.state = state;
      states.push(state);
    },
    reduceMotion,
  );
  return { card, svg, stage, states };
}

// Plays the drawing in 50 ms steps; each step lets the scripts waiting on it continue.
async function play(stage: MachineStage, seconds: number) {
  for (let step = 0; step < seconds * 20; step += 1) {
    stage.tick(0.05);
    await vi.advanceTimersByTimeAsync(50);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  installLandingMocks();
  installSvgMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing component drawings", () => {
  it.each(TYPES)("%s breaks, recovers and works again", async (type) => {
    const error = vi.spyOn(console, "error");
    const { stage, states } = mount(type);
    await play(stage, 3);

    stage.fail();
    expect(states).toEqual(["failed"]);
    stage.fail();
    await play(stage, 20);

    expect(states.slice(0, 3)).toEqual(["failed", "recovering", "healthy"]);
    expect(stage.mode).toBe("healthy");
    expect(error).not.toHaveBeenCalled();
    stage.destroy();
  });

  it.each(TYPES)("%s changes state without motion", (type) => {
    const { stage, states, svg } = mount(type, true);

    stage.fail();
    expect(svg.querySelector(".is-down")).not.toBeNull();
    vi.advanceTimersByTime(3800);

    expect(states).toEqual(["failed", "recovering", "healthy"]);
    expect(svg.querySelector(".is-down, .is-boot")).toBeNull();
    stage.destroy();
  });

  it("degrades the load balancer when only one replica breaks", async () => {
    const { stage, states } = mount("LOAD_BALANCER");
    await play(stage, 1);

    stage.autoBreak();
    await play(stage, 20);

    expect(states[0]).toBe("degraded");
    expect(states).not.toContain("failed");
    expect(states.at(-1)).toBe("healthy");
    stage.destroy();
  });

  it("breaks only the replica that was clicked", async () => {
    const { stage, states, svg } = mount("LOAD_BALANCER");
    await play(stage, 1);

    stage.click(svg.querySelector('[data-replica="1"]')!);
    await play(stage, 20);

    expect(states[0]).toBe("degraded");
    expect(states).not.toContain("failed");
    stage.destroy();
  });

  it("breaks a visible component by itself and waits after a click", async () => {
    const { card, stage, states } = mount("REDIS");
    const stop = runStages([stage]);
    vi.advanceTimersByTime(100);
    IntersectionObserverMock.show(card);

    card.click();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(states).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(states).toEqual(["failed"]);

    stop();
    stage.destroy();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(states).toEqual(["failed"]);
  });
});
