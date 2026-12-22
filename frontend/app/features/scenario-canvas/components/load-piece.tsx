import { cn } from "cn";
import {
  AXIS,
  LOAD_LEAD,
  LOAD_PIECE,
  NODE_WIDTH,
  PIECE_BOX,
  PIECE_SCALE,
  sidesOf,
} from "../canvas-pieces";
import { Cable, CONNECTOR, LEAD } from "./cable";
import Piece from "./piece";
import { TrafficDots } from "./traffic-dots";

// What the target node draws of the load: the rate and whether k6 is sending it right now.
export interface Traffic {
  label: string;
  // Requests per second, or null when the profile has no rate.
  rate: number | null;
  sending: boolean;
}

// The load as the people who use the system, to the left of its target, with their rate below. It is not an arrow
// of the graph (ADR 0012): it cannot be selected, connected or removed here, only in the Load panel.
export function LoadPiece({
  traffic,
  type,
}: Readonly<{ traffic: Traffic; type: string }>) {
  const width = PIECE_BOX.width * PIECE_SCALE;
  const start = (NODE_WIDTH - width) / 2 + LOAD_PIECE.right * PIECE_SCALE - 12;
  const end = LOAD_LEAD + sidesOf(type).left - LEAD - CONNECTOR.width;
  const d = `M${start} ${AXIS}H${end}`;
  return (
    <div
      aria-hidden
      data-testid="traffic"
      data-sending={traffic.sending || undefined}
      className="enter-soft pointer-events-none absolute top-0"
      style={{ left: -LOAD_LEAD, width: LOAD_LEAD }}
    >
      <svg
        className="absolute top-0 left-0 overflow-visible"
        width={LOAD_LEAD}
        height={PIECE_BOX.height * PIECE_SCALE}
        fill="none"
      >
        <Cable d={d} />
        {traffic.sending && <TrafficDots d={d} rate={traffic.rate ?? 1} />}
        <Piece
          type="LOAD"
          markup={LOAD_PIECE.markup}
          x={(NODE_WIDTH - width) / 2}
          width={width}
          height={PIECE_BOX.height * PIECE_SCALE}
        />
      </svg>
      <div
        className={cn(
          "absolute text-center",
          !traffic.sending && "text-muted-foreground",
        )}
        style={{ top: PIECE_BOX.height * PIECE_SCALE, width: NODE_WIDTH }}
      >
        <p className="text-[17px] leading-6 font-[620] tracking-[-0.01em]">
          Load
        </p>
        <p className="font-mono text-[13px] tabular-nums">
          {traffic.rate === null ? traffic.label : `${traffic.rate} req/s`}
        </p>
      </div>
    </div>
  );
}
