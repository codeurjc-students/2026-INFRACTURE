import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountHeatValley } from "~/features/auth/heat-valley";
import {
  fakeContext,
  installLandingMocks,
  reducedMotion,
} from "../../landing-mocks";

let drawing: ReturnType<typeof fakeContext>;
let highestDot = 0;

function mount() {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 800);
  const content = document.createElement("main");
  content.getBoundingClientRect = () => new DOMRect(400, 200, 400, 400);
  return mountHeatValley(canvas, content);
}

// The highest dot drawn while the given time goes by.
function peakDuring(ms: number) {
  highestDot = Infinity;
  vi.advanceTimersByTime(ms);
  return highestDot;
}

beforeEach(() => {
  vi.useFakeTimers();
  installLandingMocks();
  reducedMotion.matches = false;
  vi.stubGlobal(
    "Path2D",
    class {
      moveTo() {}
      arc(x: number, y: number) {
        // Only the columns under the form, where nothing may touch it.
        if (Math.abs(x - 600) < 200) highestDot = Math.min(highestDot, y);
      }
    },
  );
  drawing = fakeContext();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    drawing.context,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("heat valley", () => {
  it("answers each pulse with a wave that never reaches the form", () => {
    const valley = mount();
    vi.advanceTimersByTime(2000);
    const calm = peakDuring(1000);

    valley.pulse();
    const wave = peakDuring(1000);
    expect(wave).toBeLessThan(calm);
    expect(wave).toBeGreaterThan(600);
    valley.unmount();
  });

  it("stops drawing when the page is left", () => {
    const valley = mount();
    vi.advanceTimersByTime(500);
    valley.unmount();
    const frames = drawing.calls.clearRect;

    vi.advanceTimersByTime(1000);
    expect(drawing.calls.clearRect).toBe(frames);
  });

  it("draws one still picture per state with reduced motion", () => {
    reducedMotion.matches = true;
    const valley = mount();
    valley.pulse();
    vi.advanceTimersByTime(1000);
    expect(drawing.calls.clearRect).toBe(1);

    valley.setBroken(true);
    expect(drawing.calls.clearRect).toBe(2);
    valley.unmount();
  });
});
