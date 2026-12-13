import { CheckIcon } from "lucide-react";
import { Link } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { formatUpdated } from "../details-form-data";
import type { ScenarioDTO } from "../model/ScenarioDTO";
import ConfirmDeletion from "./confirm-deletion";

interface ScenarioCoverControl {
  isCover: boolean;
  selecting: boolean;
  disabled: boolean;
  onSelect: () => void;
}

export default function ScenarioCard({
  projectId,
  scenario,
  to = `/projects/${projectId}/scenarios/${scenario.id}`,
  coverControl,
}: {
  projectId: number;
  scenario: ScenarioDTO;
  to?: string;
  coverControl?: ScenarioCoverControl;
}) {
  const summary = (
    <>
      <h3 className="type-page-title [overflow-wrap:anywhere]">
        {scenario.name}
      </h3>
      {scenario.description && (
        <p className="line-clamp-2 type-body text-muted-foreground">
          {scenario.description}
        </p>
      )}
    </>
  );

  if (!coverControl) {
    return (
      <Link
        to={to}
        className="flex h-full flex-col gap-2 rounded-xl border bg-card p-4 text-foreground no-underline active:bg-accent pointer-fine:hover:bg-accent motion-safe:transition-[background-color,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98]"
      >
        {summary}
        <span className="mt-auto pt-2 type-caption text-muted-foreground">
          Updated {formatUpdated(scenario.updatedAt)}
        </span>
      </Link>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-clip rounded-xl border bg-card text-foreground">
      <Link
        to={to}
        className="flex flex-1 flex-col gap-2 p-4 pb-3 text-foreground no-underline active:bg-accent pointer-fine:hover:bg-accent motion-safe:transition-colors motion-safe:duration-150"
      >
        {summary}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
        <span className="type-caption text-muted-foreground">
          Updated {formatUpdated(scenario.updatedAt)}
        </span>
        {coverControl.isCover ? (
          <span className="inline-flex items-center gap-1 type-caption font-medium text-foreground">
            <CheckIcon aria-hidden="true" className="size-3.5 text-healthy-text" />
            Cover
          </span>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={coverControl.disabled}
            onClick={coverControl.onSelect}
          >
            {coverControl.selecting && <Spinner data-icon="inline-start" />}
            {coverControl.selecting ? "Setting cover…" : "Use as cover"}
          </Button>
        )}
        <ConfirmDeletion
          name={scenario.name}
          warning="Delete this scenario? Its design and its run history are lost for good, and its experiment stops if it is running."
          fields={{ intent: "delete-scenario", scenarioId: String(scenario.id) }}
        />
      </div>
    </div>
  );
}
