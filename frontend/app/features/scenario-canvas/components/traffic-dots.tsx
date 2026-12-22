import type { CSSProperties } from "react";
import { cn } from "cn";

// Requests move at one speed, so the space between them is the rate: 5 per second are 44 px apart.
const SPEED = 220;
const LENGTH = 9;

// Requests travelling along a wire at a real rate. With reduced motion they stay where they are.
export function TrafficDots({
  d,
  rate,
  lit = false,
}: Readonly<{ d: string; rate: number; lit?: boolean }>) {
  const gap = Math.min(320, Math.max(20, SPEED / rate));
  return (
    <path
      d={d}
      fill="none"
      strokeWidth={4}
      strokeLinecap="round"
      strokeDasharray={`${LENGTH} ${gap - LENGTH}`}
      className={cn(
        "wire-traffic",
        // Over a lit cable they need the opposite colour.
        lit ? "stroke-background" : "stroke-foreground",
      )}
      style={
        {
          "--wire-gap": `${gap}px`,
          animationDuration: `${gap / SPEED}s`,
        } as CSSProperties
      }
    />
  );
}
