import { XIcon } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { formatProfile } from "~/features/scenario-canvas/components/component-icon";
import type { RunRecord } from "../run-record";
import { formatCount, LOAD } from "../run-series";
import { IconButton } from "./run-frame";

const BYTES_PER_MIB = 1024 * 1024;

// "virtualUsers" reads as "Virtual users".
const spelled = (parameters: Record<string, ReactNode>): Row[] =>
  Object.entries(parameters).map(([name, value]) => [
    name
      .replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)
      .replace(/^./, (letter) => letter.toUpperCase()),
    value,
  ]);

export type Row = [label: string, value: ReactNode, tone?: "failed" | "quiet"];

export function Facts({ rows }: { rows: Row[] }) {
  return (
    <dl className="run-facts">
      {rows.map(([label, value, tone]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className={cn(tone && `is-${tone}`)}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// What it ran with. It stays as it was even if the scenario changes later.
export function setupOf(run: RunRecord, id: string): Row[] {
  if (id === LOAD) {
    const { targetKey, profile, contractVersion, parameters, seed } =
      run.execution.workload!;
    const target = run.execution.components.find(
      ({ key }) => key === targetKey,
    );
    return [
      ["Profile", formatProfile(profile)],
      ["Sent to", target?.name ?? targetKey],
      ...spelled(parameters),
      ["Seed", seed],
      ["Contract", `v${contractVersion}`],
    ];
  }
  const component = run.execution.components.find(({ key }) => key === id)!;
  const plan = run.execution.plan?.nodes.find(({ key }) => key === id);
  return [
    ...(component.profile
      ? [["Profile", formatProfile(component.profile)] as Row]
      : []),
    ...spelled(component.parameters ?? {}),
    ...(plan
      ? ([
          ["CPU limit", `${formatCount(plan.limits.cpus * 100)}% of one core`],
          [
            "Memory limit",
            `${formatCount(plan.limits.memoryBytes / BYTES_PER_MIB)} MiB`,
          ],
          ["Image", plan.container.image],
        ] as Row[])
      : []),
    ["Contract", `v${component.contractVersion ?? 1}`],
    ...(component.response ? [["Last answer", component.response] as Row] : []),
  ];
}

// The settings of one piece, beside the board.
export default function RunSetup({
  run,
  id,
  onClose,
}: {
  run: RunRecord;
  id: string;
  onClose: () => void;
}) {
  const component = run.execution.components.find(({ key }) => key === id);
  return (
    <section aria-label="Settings" className="run-panel">
      <div className="run-panel-head">
        <h3>{`Settings of ${component?.name ?? "the load"}`}</h3>
        <IconButton label="Close" onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      <div className="run-panel-body is-facts">
        <Facts rows={setupOf(run, id)} />
      </div>
    </section>
  );
}
