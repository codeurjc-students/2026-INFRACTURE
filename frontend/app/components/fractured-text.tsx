import type { CSSProperties } from "react";

function Lines({ lines }: Readonly<{ lines: readonly string[] }>) {
  return lines.map((line, index) => (
    <span className="line" key={line}>
      <span data-line style={{ "--i": index } as CSSProperties}>
        {line}
      </span>{" "}
    </span>
  ));
}

// The text is drawn twice and cut along the same crack. Inside [data-broken="true"] the lower piece slips.
export default function FracturedText({
  lines,
}: Readonly<{ lines: readonly string[] }>) {
  return (
    <span className="fracture">
      <span className="piece upper">
        <Lines lines={lines} />
      </span>
      <span className="piece lower" aria-hidden="true">
        <Lines lines={lines} />
      </span>
    </span>
  );
}
