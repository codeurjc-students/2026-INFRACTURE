import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  LinkIcon,
  LockIcon,
} from "lucide-react";
import { useState } from "react";
import { Link, useFetcher } from "react-router";
import { Menu, menuItem, MenuPopup } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import type { ProjectDTO, ProjectVisibility } from "../model/ProjectDTO";

const OPTIONS = {
  PRIVATE: {
    label: "Private",
    detail: "Only you and the administrator can see it.",
    Icon: LockIcon,
  },
  PUBLIC: {
    label: "Public",
    detail: "Anyone can look, but not edit or run it. Discover shows it once its cover has components.",
    Icon: GlobeIcon,
  },
} as const;

type VisibilityResult =
  { visibilityChanged: ProjectVisibility } | { visibilityError: string };

function resultText(result: VisibilityResult) {
  if ("visibilityError" in result) return result.visibilityError;
  return result.visibilityChanged === "PUBLIC"
    ? "Now public"
    : "Hidden from Discover";
}

// Who can see the project, as a quiet word that opens the choice.
export default function VisibilityMenu({ project }: { project: ProjectDTO }) {
  const fetcher = useFetcher<VisibilityResult>();
  const [copied, setCopied] = useState<string | null>(null);
  const saving = fetcher.state !== "idle";
  const { label, Icon } = OPTIONS[project.visibility];
  const publicPath = `/discover/${project.id}`;
  const failed =
    !copied && fetcher.data !== undefined && "visibilityError" in fetcher.data;

  function choose(visibility: ProjectVisibility) {
    if (visibility === project.visibility) return;
    setCopied(null);
    void fetcher.submit(
      { intent: "visibility", visibility },
      { method: "post", action: `/projects/${project.id}` },
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2.5">
      <Menu.Root>
        <Menu.Trigger
          aria-label={`Visibility: ${label}`}
          className="-mx-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 type-body text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent data-popup-open:bg-accent data-popup-open:text-foreground pointer-coarse:h-11 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
        >
          {saving ? (
            <Spinner className="size-3.5" />
          ) : (
            <Icon aria-hidden="true" className="size-3.5" />
          )}
          {label}
          <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-70" />
        </Menu.Trigger>
        <MenuPopup align="start" className="w-76">
          <Menu.RadioGroup
            value={project.visibility}
            disabled={saving}
            onValueChange={choose}
          >
            {(["PRIVATE", "PUBLIC"] as const).map((value) => {
              const option = OPTIONS[value];
              return (
                <Menu.RadioItem
                  key={value}
                  value={value}
                  closeOnClick
                  className={cn(menuItem, "items-start")}
                >
                  <option.Icon aria-hidden="true" className="mt-0.5" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    {option.label}
                    <span className="type-small text-muted-foreground">
                      {option.detail}
                    </span>
                  </span>
                  <span className="mt-0.5 size-4 shrink-0">
                    <Menu.RadioItemIndicator>
                      <CheckIcon />
                    </Menu.RadioItemIndicator>
                  </span>
                </Menu.RadioItem>
              );
            })}
          </Menu.RadioGroup>
          {project.visibility === "PUBLIC" && (
            <>
              <Menu.Separator className="mx-1 my-1 h-px bg-border" />
              <Menu.LinkItem
                closeOnClick
                render={<Link to={publicPath} />}
                className={menuItem}
              >
                <GlobeIcon aria-hidden="true" />
                View public page
              </Menu.LinkItem>
              <Menu.Item
                className={menuItem}
                onClick={() =>
                  void navigator.clipboard
                    .writeText(new URL(publicPath, location.href).href)
                    .then(
                      () => setCopied("Link copied"),
                      () => setCopied("Could not copy the link"),
                    )
                }
              >
                <LinkIcon aria-hidden="true" />
                Copy public link
              </Menu.Item>
            </>
          )}
        </MenuPopup>
      </Menu.Root>
      <span
        role="status"
        className={cn(
          "type-small",
          failed ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {!saving && (copied ?? (fetcher.data && resultText(fetcher.data)))}
      </span>
    </span>
  );
}
