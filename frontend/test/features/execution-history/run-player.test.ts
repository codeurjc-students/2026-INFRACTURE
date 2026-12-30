import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  firstSpeed,
  speedsFor,
  useRunPlayer,
} from "~/features/execution-history/run-player";

describe("run player", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers the speeds that leave time to look, and starts at one that ends soon", () => {
    expect(speedsFor(10)).toEqual([1]);
    expect(speedsFor(57)).toEqual([1, 5, 10]);
    expect(speedsFor(1810)).toEqual([1, 5, 10, 30, 60]);
    expect(firstSpeed(20)).toBe(1);
    expect(firstSpeed(57)).toBe(5);
    expect(firstSpeed(1810)).toBe(60);
    // Nothing is faster than the fastest.
    expect(firstSpeed(7200)).toBe(60);
  });

  it("plays at the chosen speed, goes on from any moment and stops at the end", () => {
    const { result } = renderHook(() => useRunPlayer(60));
    expect(result.current.at).toBeNull();

    act(() => result.current.toggle());
    act(() => vi.advanceTimersByTime(2_000));
    expect(result.current.at).toBeCloseTo(10);

    act(() => result.current.setSpeed(1));
    act(() => result.current.goTo(40));
    act(() => vi.advanceTimersByTime(3_000));
    expect(result.current.at).toBeCloseTo(43);
    expect(result.current.playing).toBe(true);

    act(() => result.current.toggle());
    act(() => vi.advanceTimersByTime(3_000));
    expect(result.current.at).toBeCloseTo(43);

    act(() => result.current.toggle());
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toMatchObject({ at: 60, playing: false });

    // From the end it starts over, and the whole run is one step away.
    act(() => result.current.toggle());
    expect(result.current.at).toBe(0);
    act(() => result.current.showAll());
    expect(result.current).toMatchObject({ at: null, playing: false });
  });

  it("plays from a moment as it happened, whatever the speed was", () => {
    const { result } = renderHook(() => useRunPlayer(100, 5));
    expect(result.current.at).toBe(5);

    act(() => result.current.setSpeed(10));
    act(() => result.current.watch(80));
    act(() => vi.advanceTimersByTime(3_000));
    expect(result.current).toMatchObject({ playing: true, speed: 1 });
    expect(result.current.at).toBeCloseTo(83);
  });
});
