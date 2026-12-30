import { useEffect, useState } from "react";

const FRAME_MS = 100;
const SPEEDS = [1, 5, 10, 30, 60];
const SHORTEST = 4;
const COMFORTABLE = 30;

// A speed that ends before anyone can look is no use.
export const speedsFor = (length: number) =>
  SPEEDS.filter((speed) => speed === 1 || length / speed >= SHORTEST);

export function firstSpeed(length: number) {
  const speeds = speedsFor(length);
  return (
    speeds.find((speed) => length / speed <= COMFORTABLE) ?? speeds.at(-1)!
  );
}

// Goes along a finished run like a video. Without a moment, the page shows the whole run.
export function useRunPlayer(length: number, startAt: number | null = null) {
  const [at, setAt] = useState(startAt);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(() => firstSpeed(length));

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setAt((now) => Math.min(length, (now ?? 0) + (speed * FRAME_MS) / 1000));
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [playing, speed, length]);

  if (playing && at !== null && at >= length) setPlaying(false);

  return {
    at,
    playing,
    speed,
    setSpeed,
    // Goes on from there if it was playing.
    goTo: setAt,
    // From one moment, as it happened.
    watch(from: number) {
      setSpeed(1);
      setAt(from);
      setPlaying(true);
    },
    showAll() {
      setPlaying(false);
      setAt(null);
    },
    toggle() {
      if (!playing && (at === null || at >= length)) setAt(0);
      setPlaying(!playing);
    },
  };
}
