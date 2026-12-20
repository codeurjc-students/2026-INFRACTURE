import type { CSSProperties } from "react";

const LINES = ["Break it before", "production does."];

function Lines() {
  return LINES.map((line, index) => (
    <span className="line" key={line}>
      <span data-line style={{ "--i": index } as CSSProperties}>
        {line}
      </span>{" "}
    </span>
  ));
}

// The headline is drawn twice and cut along the same crack. The lower piece slips while a city is down.
export default function FracturedHeading() {
  return (
    <h1 className="fracture" id="hero-heading">
      <span className="piece upper">
        <Lines />
      </span>
      <span className="piece lower" aria-hidden="true">
        <Lines />
      </span>
    </h1>
  );
}
