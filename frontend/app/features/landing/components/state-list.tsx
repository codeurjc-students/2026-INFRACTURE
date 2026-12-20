import { useEffect, useRef, useState, type CSSProperties } from "react";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import type { Tone } from "~/features/scenario-canvas/execution-status";

const STATES: { tone: Tone; name: string; lead: string; text: string }[] = [
  {
    tone: "healthy",
    name: "Healthy",
    lead: "No colour at all.",
    text: "It answers on time and nothing around it has noticed anything.",
  },
  {
    tone: "degraded",
    name: "Degraded",
    lead: "Amber.",
    text: "Still answering, but slowly or only partly, usually because something it depends on is in trouble.",
  },
  {
    tone: "failed",
    name: "Failed",
    lead: "Infrared, the one accent we have.",
    text: "It is down, or you took it down. Its name turns sharp, like the logo.",
  },
  {
    tone: "recovering",
    name: "Recovering",
    lead: "Blue, dashed.",
    text: "Coming back after the fault is lifted, not trusted yet.",
  },
  {
    tone: "paused",
    name: "Paused",
    lead: "Grey.",
    text: "Stopped on purpose, so it stays cold.",
  },
];

// The row under the pointer heats up; without one, the row nearest the middle of the screen does.
export default function StateList() {
  const listRef = useRef<HTMLUListElement>(null);
  const hovered = useRef(false);
  const [hot, setHot] = useState<number | null>(null);

  useEffect(() => {
    let frame = 0;
    const pick = () => {
      frame = 0;
      if (hovered.current) return;
      const middle = window.innerHeight / 2;
      const distances = [...listRef.current!.children].map((row) => {
        const box = row.getBoundingClientRect();
        return Math.abs(box.top + box.height / 2 - middle);
      });
      const nearest = Math.min(...distances);
      if (nearest < window.innerHeight * 0.45) {
        setHot(distances.indexOf(nearest));
      }
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(pick);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <ul className="state-list" ref={listRef}>
      {STATES.map(({ tone, name, lead, text }, index) => (
        <li
          key={tone}
          className={`state-row ${index === hot ? "is-hot" : ""}`}
          data-s={tone}
          style={{ "--i": index } as CSSProperties}
          onPointerEnter={() => {
            hovered.current = true;
            setHot(index);
          }}
          onPointerLeave={() => {
            hovered.current = false;
          }}
        >
          <span className="state-name">
            <StatusIcon tone={tone} className="ico" />
            {name}
          </span>
          <p className="state-desc">
            <b>{lead}</b> {text}
          </p>
        </li>
      ))}
    </ul>
  );
}
