import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FaultDemo from "~/features/landing/components/fault-demo";
import {
  installLandingMocks,
  installSvgMocks,
  IntersectionObserverMock,
  reducedMotion,
} from "../../landing-mocks";

function enter(step: string) {
  act(() =>
    IntersectionObserverMock.show(
      document.querySelector(`[data-step="${step}"]`)!,
    ),
  );
}

function wait(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

const component = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.useFakeTimers();
  installLandingMocks();
  installSvgMocks();
  reducedMotion.matches = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing fault demo", () => {
  it("runs, breaks the selected component and brings it back", () => {
    render(<FaultDemo />);

    fireEvent.click(component("Run"));
    fireEvent.click(component("Redis cache, Healthy"));
    fireEvent.click(component("Inject fault"));
    expect(component("Redis cache, Failed")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(component("HTTP Service catalog, Healthy")).toBeInTheDocument();

    wait(550);
    expect(component("HTTP Service catalog, Degraded")).toBeInTheDocument();

    fireEvent.click(component("Stop fault"));
    expect(component("Redis cache, Recovering")).toBeInTheDocument();
    wait(1600);
    expect(component("Redis cache, Healthy")).toBeInTheDocument();
    expect(component("Inject fault")).toBeInTheDocument();
  });

  it("follows the story as the visitor scrolls", () => {
    render(<FaultDemo />);

    enter("running");
    expect(component("Inject fault")).toBeInTheDocument();
    enter("failed");
    wait(800);
    expect(component("PostgreSQL orders-db, Failed")).toBeInTheDocument();
    expect(component("Worker orders, Degraded")).toBeInTheDocument();
    enter("recover");
    wait(300);
    expect(component("PostgreSQL orders-db, Recovering")).toBeInTheDocument();
    wait(1600);
    expect(component("PostgreSQL orders-db, Healthy")).toBeInTheDocument();
    enter("draft");
    expect(component("Run")).toBeInTheDocument();
  });

  it("draws the latency and the clock only while it is on screen", () => {
    const { container } = render(<FaultDemo />);
    const demo = screen.getByRole("group", {
      name: "Example scenario: Black Friday peak",
    });
    const dots = () =>
      [...container.querySelectorAll(".metric-chart path")]
        .map((path) => path.getAttribute("d")!.split("M").length - 1)
        .reduce((total, count) => total + count);
    const coldLine = dots();
    fireEvent.click(component("Run"));
    wait(1000);
    fireEvent.click(component("Inject fault"));
    wait(1000);
    expect(dots()).toBe(coldLine);

    act(() => IntersectionObserverMock.show(demo));
    wait(1200);
    expect(dots()).toBeGreaterThan(coldLine);
    expect(screen.getByText("00:02:11")).toBeInTheDocument();

    act(() => IntersectionObserverMock.show(demo, false));
    const drawn = dots();
    wait(1000);
    expect(dots()).toBe(drawn);
  });
});
