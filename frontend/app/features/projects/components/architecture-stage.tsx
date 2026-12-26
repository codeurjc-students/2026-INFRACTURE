// A live architecture you can zoom and move. A design too big to read
// whole gets a short tour when it comes into view: the camera starts at the load and follows the requests
// to the end, then shows everything again. Any touch, drag, key or button stops the tour.
import { MinusIcon, PlayIcon, PlusIcon, ScanIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import ArchitectureSketch, { sketchBox, sketchTour } from "./architecture-sketch";

// Room kept around the drawing for the labels laid over the stage.
const INSET = { top: 52, right: 24, bottom: 56, left: 24 };
const MAX_FIT = 1.6;
const MAX_ZOOM = 2;
// Below this fit the text is too small to read, so the design earns a tour.
const READABLE = 0.8;
const TOUR_SCALE = 1;
const MOVE = "cubic-bezier(0.65, 0, 0.35, 1)";

type View = { s: number; x: number; y: number };

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

export default function ArchitectureStage({
  graph,
  active,
  highlight,
  label,
}: {
  graph: PublicScenarioGraphDTO;
  active: boolean;
  highlight?: readonly string[];
  label: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const box = useMemo(() => sketchBox(graph), [graph]);
  const tour = useMemo(() => sketchTour(graph), [graph]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [tween, setTween] = useState(0);
  const [touring, setTouring] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const roomW = size.w - INSET.left - INSET.right;
  const roomH = size.h - INSET.top - INSET.bottom;
  const fit =
    size.w > 0 ? Math.min(roomW / box.width, roomH / box.height, MAX_FIT) : 0;
  const large = fit > 0 && fit < READABLE;

  // Keeps the drawing in the room: centred when it fits, never pushed past its own edges.
  const place = useCallback(
    (s: number, x?: number, y?: number): View => {
      const axis = (
        room: number,
        start: number,
        length: number,
        value?: number,
      ) => {
        const scaled = length * s;
        if (scaled <= room || value === undefined)
          return start + (room - scaled) / 2;
        return Math.min(start, Math.max(start + room - scaled, value));
      };
      return {
        s,
        x: axis(roomW, INSET.left, box.width, x),
        y: axis(roomH, INSET.top, box.height, y),
      };
    },
    [roomW, roomH, box.width, box.height],
  );

  const fitted = place(fit);
  const current = view ?? fitted;
  const zoomed = current.s > fit + 0.01;

  const stopTour = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setTouring(false);
    setTween(0);
  }, []);

  const startTour = useCallback(() => {
    if (!large || reduced) return;
    stopTour();
    setTouring(true);
    const s = Math.max(TOUR_SCALE, fit);
    // Centres the camera on a point of the drawing; place() keeps the drawing inside the room.
    const on = ([px, py]: [number, number]) =>
      place(
        s,
        INSET.left + roomW / 2 - (px - box.minX) * s,
        INSET.top + roomH / 2 - (py - box.minY) * s,
      );
    const start = on(tour.from);
    const end = on(tour.to);
    const travel = Math.hypot(start.x - end.x, start.y - end.y);
    const duration = Math.min(9000, Math.max(3500, (travel / 90) * 1000));
    const at = (ms: number, fn: () => void) =>
      timers.current.push(setTimeout(fn, ms));
    at(0, () => {
      setTween(900);
      setView(start);
    });
    at(1700, () => {
      setTween(duration);
      setView(end);
    });
    at(1700 + duration + 900, () => {
      setTween(800);
      setView(null);
    });
    at(1700 + duration + 1800, () => {
      setTouring(false);
      setTween(0);
    });
  }, [large, reduced, fit, place, stopTour, roomW, roomH, box, tour]);

  // The tour plays once each time the card comes into view; leaving resets the camera.
  useEffect(() => {
    if (!active) {
      stopTour();
      setView(null);
      return;
    }
    const wait = setTimeout(startTour, 600);
    return () => clearTimeout(wait);
    // Only a change of card should restart it, not a resize.
  }, [active]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  function zoomAt(factor: number, px = size.w / 2, py = size.h / 2) {
    stopTour();
    const s = Math.min(MAX_ZOOM, Math.max(fit, current.s * factor));
    if (s <= fit + 0.001) {
      setView(null);
      return;
    }
    // The point under the pointer stays where it is.
    const ratio = s / current.s;
    setView(
      place(s, px - (px - current.x) * ratio, py - (py - current.y) * ratio),
    );
  }

  function panBy(dx: number, dy: number) {
    setView((v) => {
      const base = v ?? fitted;
      return place(base.s, base.x + dx, base.y + dy);
    });
  }

  // Ctrl or a trackpad pinch zooms; a sideways swipe moves a zoomed design; anything else scrolls the feed.
  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const el = stage.current;
    if (!el) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(
        Math.exp(-event.deltaY * 0.01),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    } else if (zoomed && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      event.preventDefault();
      stopTour();
      panBy(-event.deltaX, 0);
    }
  });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => handleWheel(event);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const percent = Math.round(current.s * 100);

  return (
    <div
      ref={stage}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Plus and minus zoom, arrow keys move, 0 shows everything.`}
      onPointerDown={(event) => {
        if (touring) {
          stopTour();
          // A finger on a playing tour usually means "next design": give the swipe back to the feed.
          if (event.pointerType === "touch") {
            setView(null);
            return;
          }
        }
        if (!zoomed || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d || d.id !== event.pointerId) return;
        panBy(event.clientX - d.x, event.clientY - d.y);
        drag.current = { ...d, x: event.clientX, y: event.clientY };
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        const keys: Record<string, () => void> = {
          "+": () => zoomAt(1.25),
          "=": () => zoomAt(1.25),
          "-": () => zoomAt(0.8),
          "0": () => {
            stopTour();
            setView(null);
          },
          ArrowLeft: () => panBy(60, 0),
          ArrowRight: () => panBy(-60, 0),
          ArrowUp: () => panBy(0, 60),
          ArrowDown: () => panBy(0, -60),
        };
        const action = keys[event.key];
        if (!action) return;
        // Arrows only move a zoomed design; otherwise they keep scrolling the feed.
        if (event.key.startsWith("Arrow") && !zoomed) return;
        event.preventDefault();
        event.stopPropagation();
        if (touring) stopTour();
        action();
      }}
      className={`absolute inset-0 overflow-hidden outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset ${
        zoomed ? "cursor-grab touch-none active:cursor-grabbing" : "touch-pan-y"
      }`}
    >
      {fit > 0 && (
        <div
          className="absolute top-0 left-0 origin-top-left will-change-transform"
          style={{
            width: box.width,
            height: box.height,
            transform: `translate(${current.x}px, ${current.y}px) scale(${current.s})`,
            transition: tween ? `transform ${tween}ms ${MOVE}` : undefined,
          }}
        >
          <ArchitectureSketch
            graph={graph}
            live={active}
            zoom={current.s}
            highlight={highlight}
            className="block size-full"
          />
        </div>
      )}
      <div
        className="absolute right-3 bottom-3 z-10 flex items-center gap-0.5 rounded-lg border bg-card/90 p-0.5 backdrop-blur-sm sm:right-4 sm:bottom-4"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {large && (
          <button
            type="button"
            aria-label="Follow the requests"
            title="Follow the requests"
            disabled={touring || reduced}
            onClick={startTour}
            className="grid size-8 place-items-center rounded-md text-muted-foreground disabled:opacity-40 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
          >
            <PlayIcon className="size-4" />
          </button>
        )}
        <button
          type="button"
          aria-label="Zoom out"
          disabled={!zoomed}
          onClick={() => zoomAt(0.8)}
          className="grid size-8 place-items-center rounded-md text-muted-foreground disabled:opacity-40 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
        >
          <MinusIcon className="size-4" />
        </button>
        <span className="w-11 text-center font-mono text-xs text-muted-foreground tabular-nums">
          {percent}%
        </span>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={current.s >= MAX_ZOOM}
          onClick={() => zoomAt(1.25)}
          className="grid size-8 place-items-center rounded-md text-muted-foreground disabled:opacity-40 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
        >
          <PlusIcon className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Show everything"
          title="Show everything"
          disabled={!zoomed && !touring}
          onClick={() => {
            stopTour();
            setTween(400);
            setView(null);
          }}
          className="grid size-8 place-items-center rounded-md text-muted-foreground disabled:opacity-40 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
        >
          <ScanIcon className="size-4" />
        </button>
      </div>
      {touring && (
        <p className="pointer-events-none absolute bottom-4 left-4 z-10 hidden type-small text-muted-foreground sm:block">
          Following the requests · touch to stop
        </p>
      )}
    </div>
  );
}
