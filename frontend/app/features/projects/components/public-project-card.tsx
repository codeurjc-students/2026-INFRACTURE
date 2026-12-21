import { GlobeIcon } from "lucide-react";
import { Link } from "react-router";
import { formatDate } from "../details-form-data";
import type { ProjectDTO } from "../model/ProjectDTO";
import ProjectCover from "./project-cover";

export default function PublicProjectCard({
  project,
}: {
  project: ProjectDTO;
}) {
  return (
    <Link
      to={`/discover/${project.id}`}
      className="group flex h-full flex-col gap-4 rounded-xl text-foreground no-underline outline-offset-4 motion-safe:transition-[scale] motion-safe:duration-150 motion-safe:active:scale-[0.985]"
    >
      <ProjectCover
        coverUrl={project.coverUrl}
        className="aspect-2/1 rounded-xl"
      />
      <div className="flex flex-1 flex-col gap-1.5">
        <h2 className="font-display text-2xl leading-[1.15] font-[640] tracking-[-0.025em] [overflow-wrap:anywhere]">
          {project.name}
        </h2>
        {project.description && (
          <p className="line-clamp-2 text-[15px] leading-[1.45] text-muted-foreground">
            {project.description}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 type-small text-muted-foreground">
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
