import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ComponentParts from "~/features/landing/components/component-parts";
import SpareComparison from "~/features/landing/components/spare-comparison";
import {
  installLandingMocks,
  installSvgMocks,
  IntersectionObserverMock,
  reducedMotion,
} from "../../landing-mocks";

beforeEach(() => {
  vi.useFakeTimers();
  installLandingMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answersOf = (name: string) =>
  [...screen.getByRole("region", { name }).querySelectorAll(".answers i")].map(
    (bar) => bar.getAttribute("data-answered"),
  );
const failed = (answers: (string | null)[]) =>
  answers.flatMap((answer, index) => (answer === "false" ? [index] : []));

describe("landing sections", () => {
  it("shows the outcome of both systems when motion is not wanted", () => {
    render(<SpareComparison />);

    expect(failed(answersOf("One catalog"))).toHaveLength(20);
    expect(failed(answersOf("Two catalogs"))).toEqual([0, 2]);
    expect(screen.getByText("18 of 20 requests answered.")).toBeInTheDocument();
  });

  it("plays the fault in both systems and ends with the same outcome", async () => {
    reducedMotion.matches = false;
    installSvgMocks();
    let frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
      frames.push(frame),
    );
    vi.stubGlobal("cancelAnimationFrame", () => {});
    render(<SpareComparison />);
    const scenes = ["One catalog", "Two catalogs"].map((name) =>
      screen.getByRole("region", { name }),
    );
    scenes.forEach((scene) => IntersectionObserverMock.show(scene));

    let now = performance.now();
    await act(async () => {
      for (let step = 0; step < 400; step += 1) {
        now += 50;
        const due = frames;
        frames = [];
        due.forEach((frame) => frame(now));
        // Lets the scripts of the scene go on.
        for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
      }
    });

    const [one, two] = ["One catalog", "Two catalogs"].map(answersOf);
    expect(one.filter(Boolean)).toHaveLength(20);
    expect(two.filter(Boolean)).toHaveLength(20);
    expect(failed(one)).toHaveLength(20);
    expect(failed(two)).toEqual([0, 2]);

    fireEvent.click(screen.getByRole("button", { name: "Play again" }));
    expect(answersOf("One catalog").filter(Boolean)).toHaveLength(0);
  });

  it("breaks a component from its button and announces its state", () => {
    render(<ComponentParts />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);

    fireEvent.click(screen.getByRole("button", { name: "Break PostgreSQL" }));
    expect(
      screen.getByRole("button", { name: "PostgreSQL: Failed" }),
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2400));
    expect(
      screen.getByRole("button", { name: "PostgreSQL: Recovering" }),
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1400));
    expect(
      screen.getByRole("button", { name: "Break PostgreSQL" }),
    ).toBeInTheDocument();
  });

  it("breaks a component from its drawing", () => {
    const { container } = render(<ComponentParts />);
    fireEvent.click(container.querySelectorAll(".part .ill")[3]);
    expect(
      screen.getByRole("button", { name: "Redis: Failed" }),
    ).toBeInTheDocument();
  });
});
