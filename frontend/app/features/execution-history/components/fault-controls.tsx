import { PlayIcon, PowerOffIcon } from "lucide-react";
import { cn } from "cn";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { openFaultFor } from "../run-faults";
import type { RunRecord } from "../run-record";

export interface FaultControls {
  busyKeys: ReadonlySet<string>;
  error: string | null;
  dismissError: () => void;
  stopComponent: (componentKey: string) => void;
  startComponent: (faultId: number, componentKey: string) => void;
}

// Stops a component as a crash would, and starts it again. It is one button in every state, and it is never
// disabled, so the keyboard does not lose its place while Docker works.
export function FaultButton({
  run,
  id,
  controls,
}: {
  run: RunRecord;
  id: string;
  controls: FaultControls;
}) {
  const component = run.execution.components.find(({ key }) => key === id);
  if (!component) return null;
  const fault = openFaultFor(run.execution, id);
  const working =
    fault?.status === "PENDING" ||
    fault?.status === "REVERTING" ||
    controls.busyKeys.has(id);
  const starts = fault?.status === "ACTIVE" || fault?.status === "REVERTING";
  const verb = starts ? "Start" : "Stop";
  const doing = starts ? "Starting" : "Stopping";
  const Icon = starts ? PlayIcon : PowerOffIcon;
  return (
    <Button
      type="button"
      variant={starts ? "outline" : "default"}
      size="sm"
      aria-label={`${working ? doing : verb} ${component.name}`}
      aria-disabled={working || undefined}
      title={
        starts
          ? "Starts the same container again, with its data"
          : "Stops it at once, as a crash would. The run goes on"
      }
      className={cn("run-fault", !starts && "is-stop")}
      onClick={() => {
        if (working) return;
        if (fault) controls.startComponent(fault.id, id);
        else controls.stopComponent(id);
      }}
    >
      {working ? (
        <Spinner data-icon="inline-start" aria-hidden="true" />
      ) : (
        <Icon data-icon="inline-start" aria-hidden="true" />
      )}
      {working ? `${doing}…` : verb}
    </Button>
  );
}
