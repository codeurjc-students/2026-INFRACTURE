import type { SVGProps } from "react";
import { cn } from "cn";
import { PIECE_BOX, pieceOf } from "../canvas-pieces";
import "./piece.css";

// The drawing of a component on a canvas. Decorative: its name is always next to it. Its parts move while it
// is live, and only then.
export default function Piece({
  type,
  markup = pieceOf(type).markup,
  live = false,
  className,
  ...props
}: Readonly<
  { type: string; markup?: string; live?: boolean } & Omit<
    SVGProps<SVGSVGElement>,
    "type"
  >
>) {
  return (
    <svg
      {...props}
      aria-hidden="true"
      viewBox={`0 0 ${PIECE_BOX.width} ${PIECE_BOX.height}`}
      className={cn("piece", live && "piece-live", className)}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
