import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountGlobe } from "~/features/landing/globe";
import { mountHorizon } from "~/features/landing/horizon";
import {
  fakeContext,
  installLandingMocks,
  IntersectionObserverMock,
} from "../../landing-mocks";

function section() {
  const element = document.createElement("section");
  Object.defineProperties(element, {
    clientWidth: { value: 400 },
    clientHeight: { value: 300 },
    offsetWidth: { value: 400 },
    offsetHeight: { value: 300 },
  });
  element.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  return element;
}

function globe(reduceMotion: boolean, onFault = vi.fn(), hero = section()) {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  return mountGlobe({
    hero,
    canvas,
    copy: section(),
    header: section(),
    reduceMotion,
    onFault,
  });
}

function horizonCanvas() {
  const canvas = document.createElement("canvas");
  Object.defineProperties(canvas, {
    clientWidth: { value: 400 },
    clientHeight: { value: 200 },
  });
  return canvas;
}

let dots = 0;
let drawing: ReturnType<typeof fakeContext>;

beforeEach(() => {
  vi.useFakeTimers();
  installLandingMocks();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
  dots = 0;
  vi.stubGlobal(
    "Path2D",
    class {
      moveTo() {}
      arc() {
        dots += 1;
      }
    },
  );
  drawing = fakeContext();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(
    drawing.context as never,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing canvases", () => {
  it("draws the globe while it is visible and stops when it unmounts", () => {
    const unmount = globe(false);
    vi.advanceTimersByTime(2000);
    const drawn = drawing.calls.clearRect;
    expect(drawn).toBeGreaterThan(1);
    expect(drawing.calls.drawImage).toBeGreaterThan(0);

    unmount();
    vi.advanceTimersByTime(2000);
    expect(drawing.calls.clearRect).toBe(drawn);
  });

  it("draws a still globe with reduced motion", () => {
    const unmount = globe(true);
    vi.advanceTimersByTime(500);
    const drawn = drawing.calls.clearRect;
    expect(drawn).toBeGreaterThan(0);

    vi.advanceTimersByTime(2000);
    expect(drawing.calls.clearRect).toBe(drawn);
    unmount();
  });

  it("breaks the city that is clicked and recovers it with a second click", () => {
    const onFault = vi.fn();
    const hero = section();
    const unmount = globe(false, onFault, hero);
    vi.advanceTimersByTime(2000);
    expect(onFault).toHaveBeenLastCalledWith("Frankfurt");

    const click = () => fireEvent.click(hero, { clientX: 10, clientY: 290 });
    click();
    const city = onFault.mock.lastCall![0];
    expect(city).toEqual(expect.any(String));
    expect(city).not.toBe("Frankfurt");

    click();
    expect(onFault).toHaveBeenLastCalledWith(null);
    unmount();
  });

  it("moves the horizon while it is visible and stops when it unmounts", () => {
    const canvas = horizonCanvas();
    const unmount = mountHorizon(canvas, false);
    expect(drawing.calls.clearRect).toBe(1);
    IntersectionObserverMock.show(canvas);
    vi.advanceTimersByTime(1000);
    const drawn = drawing.calls.clearRect;
    expect(drawn).toBeGreaterThan(1);

    unmount();
    vi.advanceTimersByTime(1000);
    expect(drawing.calls.clearRect).toBe(drawn);
  });

  it("draws the horizon once with reduced motion", () => {
    const canvas = horizonCanvas();
    const unmount = mountHorizon(canvas, true);
    IntersectionObserverMock.show(canvas);
    vi.advanceTimersByTime(1000);

    expect(drawing.calls.clearRect).toBe(1);
    expect(dots).toBeGreaterThan(0);
    unmount();
  });
});
