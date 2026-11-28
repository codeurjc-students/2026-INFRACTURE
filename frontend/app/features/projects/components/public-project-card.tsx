import { GlobeIcon, NetworkIcon } from "lucide-react";
import { Link } from "react-router";
import { formatDate } from "../details-form-data";
import type { ProjectDTO } from "../model/ProjectDTO";

export default function PublicProjectCard({
  project,
}: {
  project: ProjectDTO;
}) {
  return (
    <Link
      to={`/discover/${project.id}`}
      className="flex h-full flex-col overflow-clip rounded-xl border bg-card text-foreground no-underline active:bg-accent pointer-fine:hover:bg-accent motion-safe:transition-[background-color,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98]"
    >
      <div className="mx-2 mt-2 grid h-40 place-items-center rounded-[8px] bg-background">
        <NetworkIcon
          aria-hidden="true"
          strokeWidth={1.4}
          className="size-14 rotate-180 text-connection"
        />
      </div>
      <div className="flex flex-1 flex-col gap-2 px-4 pt-4 pb-2">
        <h2 className="font-display text-[26px] leading-[1.1] font-[660] tracking-[-0.025em] [overflow-wrap:anywhere]">
          {project.name}
        </h2>
        {project.description && (
          <p className="line-clamp-2 type-body text-muted-foreground">
            {project.description}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 pt-3 pb-4 type-caption text-muted-foreground">
        <span>
          By {project.author.displayName}{" "}
          <span className="text-muted-foreground/80">
            @{project.author.username}
          </span>
        </span>
        {project.publishedAt && (
          <span className="inline-flex items-center gap-1.5">
            <GlobeIcon aria-hidden="true" className="size-3.5" />
            Published {formatDate(project.publishedAt)}
          </span>
        )}
      </div>
    </Link>
  );
}
