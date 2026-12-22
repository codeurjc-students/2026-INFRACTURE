import { CheckIcon, ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Menu, menuItem, MenuPopup } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { getAllScenarios } from "../api/scenario-service";
import type { ScenarioDTO } from "../model/ScenarioDTO";

// Goes from one scenario to another of the same project without leaving the page.
export default function ScenarioSwitcher({
  projectId,
  scenarioId,
  view,
}: {
  projectId: number;
  scenarioId: number;
  // The page of a scenario to stay in; its design unless said.
  view?: "executions";
}) {
  const [scenarios, setScenarios] = useState<ScenarioDTO[] | null>(null);
  const [failed, setFailed] = useState(false);

  function load() {
    setFailed(false);
    getAllScenarios(String(projectId)).then(setScenarios, () =>
      setFailed(true),
    );
  }

  return (
    <Menu.Root onOpenChange={(open) => open && load()}>
      <Menu.Trigger
        aria-label="Switch scenario"
        title="Switch scenario"
        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent data-popup-open:bg-accent data-popup-open:text-foreground pointer-coarse:size-9 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
      >
        <ChevronDownIcon className="size-4" />
      </Menu.Trigger>
      <MenuPopup align="start" className="max-h-96 w-72 overflow-y-auto">
        {!scenarios && (
          <p
            role="status"
            className="flex items-center gap-2 px-2.5 py-2 type-body text-muted-foreground"
          >
            {failed ? (
              "The scenarios could not be loaded."
            ) : (
              <>
                <Spinner /> Loading…
              </>
            )}
          </p>
        )}
        {scenarios?.map(({ id, name }) => (
          <Menu.LinkItem
            key={id}
            closeOnClick
            render={
              <Link
                to={`/projects/${projectId}/scenarios/${id}${view ? `/${view}` : ""}`}
              />
            }
            aria-current={id === scenarioId ? "page" : undefined}
            className={menuItem}
          >
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {id === scenarioId && <CheckIcon aria-hidden="true" />}
          </Menu.LinkItem>
        ))}
        <Menu.Separator className="mx-1 my-1 h-px bg-border" />
        <Menu.LinkItem
          closeOnClick
          render={<Link to={`/projects/${projectId}/scenarios/new`} />}
          className={menuItem}
        >
          <PlusIcon aria-hidden="true" />
          New scenario
        </Menu.LinkItem>
      </MenuPopup>
    </Menu.Root>
  );
}
