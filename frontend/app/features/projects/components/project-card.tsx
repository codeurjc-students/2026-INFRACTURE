import { GlobeIcon, LockIcon } from "lucide-react";
import { Link } from "react-router";
import type { ProjectDTO } from "../model/ProjectDTO";
import { formatUpdated } from "../details-form-data";
import ProjectCover from "./project-cover";

export default function ProjectCard({ project }: { project: ProjectDTO }) {
  return (
    <Link
      to={`/projects/${project.id}`}
      className="flex h-full flex-col overflow-clip rounded-xl border bg-card text-foreground no-underline active:bg-accent pointer-fine:hover:bg-accent motion-safe:transition-[background-color,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98]"
    >
      <ProjectCover coverUrl={project.coverUrl} className="mx-2 mt-2 h-40" />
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
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1.5 px-4 pt-3 pb-4 type-caption text-muted-foreground">
        <span>Updated {formatUpdated(project.updatedAt)}</span>
        <span className="inline-flex items-center gap-1.5">
          {project.visibility === "PUBLIC" ? (
            <>
              <GlobeIcon aria-hidden="true" className="size-3.5" />
              Public
            </>
          ) : (
            <>
              <LockIcon aria-hidden="true" className="size-3.5" />
              Private
            </>
          )}
        </span>
      </div>
    </Link>
  );
}
