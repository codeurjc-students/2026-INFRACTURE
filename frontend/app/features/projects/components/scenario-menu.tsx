import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { useFetcher } from "react-router";
import { Menu, menuItem, MenuPopup, MoreTrigger } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import {
  disabledCopyReason,
  disabledTemplateNames,
} from "../clone-scenario";
import type { ProjectDTO } from "../model/ProjectDTO";
import type { ScenarioDTO } from "../model/ScenarioDTO";
import CloneScenarioDialog from "./clone-scenario-dialog";
import DeleteDialog from "./delete-dialog";

export default function ScenarioMenu({
  project,
  scenario,
  graph = null,
  templates = null,
  className,
}: {
  project: ProjectDTO;
  scenario: ScenarioDTO;
  graph?: PublicScenarioGraphDTO | null;
  templates?: ComponentTemplateDTO[] | null;
  className?: string;
}) {
  const fetcher = useFetcher<
    { coverUpdated: ProjectDTO } | { coverError: string }
  >();
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const action = `/projects/${project.id}`;
  const isCover = project.coverScenarioId === scenario.id;
  const saving = fetcher.state !== "idle";
  const disabledReason = disabledCopyReason(
    disabledTemplateNames(graph, templates),
  );

  return (
    <>
      <Menu.Root>
        <MoreTrigger
          label={`More options for ${scenario.name}`}
          className={className}
        />
        <MenuPopup>
          <Menu.CheckboxItem
            checked={isCover}
            disabled={isCover || saving}
            onCheckedChange={() =>
              void fetcher.submit(
                { intent: "cover", scenarioId: String(scenario.id) },
                { method: "post", action },
              )
            }
            className={menuItem}
          >
            <span className="flex-1">
              {isCover ? "This is the cover" : "Use as project cover"}
            </span>
            {saving && <Spinner />}
            <Menu.CheckboxItemIndicator>
              <CheckIcon />
            </Menu.CheckboxItemIndicator>
          </Menu.CheckboxItem>
          {!saving && fetcher.data && "coverError" in fetcher.data && (
            <p
              role="alert"
              className="max-w-64 px-2.5 py-1 type-small text-destructive"
            >
              {fetcher.data.coverError}
            </p>
          )}
          <Menu.Item
            disabled={disabledReason !== null}
            className={menuItem}
            onClick={() => {
              if (!disabledReason) setDuplicating(true);
            }}
          >
            {disabledReason ? (
              <span className="flex flex-col">
                <span>Duplicate…</span>
                <span className="type-caption text-muted-foreground">
                  {disabledReason}
                </span>
              </span>
            ) : (
              "Duplicate…"
            )}
          </Menu.Item>
          <Menu.Item
            className={cn(menuItem, "text-destructive")}
            onClick={() => setDeleting(true)}
          >
            Delete scenario…
          </Menu.Item>
        </MenuPopup>
      </Menu.Root>
      <CloneScenarioDialog
        open={duplicating}
        onOpenChange={setDuplicating}
        mode="duplicate"
        sourceProject={project}
        sourceScenario={scenario}
        sourceComponentCount={graph?.components.length ?? 0}
        returnTo={action}
      />
      <DeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        name={scenario.name}
        warning="Its design and its run history are lost for good, and its experiment stops if it is running."
        action={action}
        fields={{ intent: "delete-scenario", scenarioId: String(scenario.id) }}
      />
    </>
  );
}
