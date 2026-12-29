import { cn } from "cn";
import { CopyIcon } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { Button, buttonVariants } from "~/components/ui/button";
import {
  disabledCopyReason,
  loginRedirectPath,
} from "../clone-scenario";
import type { ProjectDTO, ProjectVisibility } from "../model/ProjectDTO";
import type { ScenarioDTO } from "../model/ScenarioDTO";
import CloneScenarioDialog from "./clone-scenario-dialog";

export interface CloneScenarioTriggerProps {
  mode: "clone" | "duplicate";
  sourceProject: Pick<ProjectDTO, "id" | "name"> & {
    visibility?: ProjectVisibility;
  };
  sourceScenario: Pick<ScenarioDTO, "id" | "name" | "description">;
  sourceComponentCount: number;
  disabledTemplates: string[];
  signedIn: boolean;
  returnTo: string;
  hasUnsavedChanges?: boolean;
  variant?: "outline" | "ghost";
  compact?: boolean;
  className?: string;
}

export default function CloneScenarioTrigger({
  mode,
  sourceProject,
  sourceScenario,
  sourceComponentCount,
  disabledTemplates,
  signedIn,
  returnTo,
  hasUnsavedChanges = false,
  variant = "outline",
  compact = false,
  className,
}: Readonly<CloneScenarioTriggerProps>) {
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const label = mode === "duplicate" ? "Duplicate" : "Clone";
  const reason = disabledCopyReason(disabledTemplates);

  // Uses aria-disabled instead of HTML disabled so the button stays keyboard-focusable
  // and exposes the disabled template reason to hover and assistive tech (Button applies disabled:pointer-events-none).
  if (reason) {
    return (
      <span
        className={cn(
          "group relative inline-flex items-center",
          className,
        )}
      >
        <Button
          type="button"
          variant={variant}
          size="sm"
          aria-disabled="true"
          aria-describedby={reasonId}
          aria-label={`${label} ${sourceScenario.name} unavailable`}
          onClick={(event) => event.preventDefault()}
          className="cursor-not-allowed opacity-50"
        >
          <CopyIcon data-icon="inline-start" className="size-3.5" />
          <span className={compact ? "max-lg:sr-only" : undefined}>
            {label}
          </span>
        </Button>
        <span
          id={reasonId}
          role="tooltip"
          className="pointer-events-none absolute top-full right-0 z-30 mt-1.5 w-max max-w-52 rounded-md border bg-popover px-2.5 py-1 type-caption text-muted-foreground opacity-0 shadow-md transition-opacity duration-150 group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
        >
          {reason}
        </span>
      </span>
    );
  }

  if (!signedIn) {
    return (
      <Link
        to={loginRedirectPath(returnTo)}
        aria-label={`Sign in to clone ${sourceScenario.name}`}
        className={cn(
          buttonVariants({ variant, size: "sm" }),
          "no-underline",
          className,
        )}
      >
        <CopyIcon data-icon="inline-start" className="size-3.5" />
        <span className={compact ? "max-lg:sr-only" : undefined}>
          {label}
        </span>
      </Link>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size="sm"
        aria-label={`${label} ${sourceScenario.name}`}
        onClick={() => setOpen(true)}
        className={className}
      >
        <CopyIcon data-icon="inline-start" className="size-3.5" />
        <span className={compact ? "max-lg:sr-only" : undefined}>
          {label}
        </span>
      </Button>
      <CloneScenarioDialog
        open={open}
        onOpenChange={setOpen}
        mode={mode}
        sourceProject={sourceProject}
        sourceScenario={sourceScenario}
        sourceComponentCount={sourceComponentCount}
        returnTo={returnTo}
        hasUnsavedChanges={hasUnsavedChanges}
      />
    </>
  );
}
