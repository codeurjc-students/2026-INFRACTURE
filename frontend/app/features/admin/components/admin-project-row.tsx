import { GlobeIcon, LockIcon, UserIcon } from "lucide-react";
import { Link } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import type { AdminProjectDTO } from "~/features/admin/model/AdminProjectDTO";
import ProjectCover from "~/features/projects/components/project-cover";
import { formatDate } from "~/features/projects/details-form-data";

export default function AdminProjectRow({
  project,
  isOwnProject,
}: {
  project: AdminProjectDTO;
  isOwnProject: boolean;
}) {
  const isPublic = project.visibility === "PUBLIC";

  return (
    <div className="grid grid-cols-1 items-center gap-4 px-5 py-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.9fr)_8.5rem_6.5rem]">
      <div className="flex min-w-0 items-center gap-3.5">
        <ProjectCover
          coverUrl={project.coverUrl}
          className="h-14 w-24 shrink-0 rounded-lg"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate type-body font-medium text-foreground">
            {project.name}
          </p>
          {project.description && (
            <p className="line-clamp-1 type-small text-muted-foreground">
              {project.description}
            </p>
          )}
          <p className="mt-0.5 type-caption text-muted-foreground">
            Created {formatDate(project.createdAt)}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <UserIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="truncate type-small font-medium text-foreground">
            {project.owner.displayName}
          </span>
          {isOwnProject && (
            <span className="rounded-full border bg-accent px-2 py-0.5 type-caption text-foreground">
              Yours
            </span>
          )}
          {!project.owner.active && (
            <span className="rounded-full border bg-muted px-2 py-0.5 type-caption text-muted-foreground">
              Inactive
            </span>
          )}
        </div>
        <span className="truncate type-caption text-muted-foreground">
          @{project.owner.username}
        </span>
      </div>

      <div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 type-caption font-medium ${
            isPublic
              ? "border-healthy/30 bg-healthy/10 text-healthy-text"
              : "bg-muted/60 text-muted-foreground"
          }`}
        >
          {isPublic ? (
            <GlobeIcon aria-hidden="true" className="size-3" />
          ) : (
            <LockIcon aria-hidden="true" className="size-3" />
          )}
          {isPublic ? "Public" : "Private"}
        </span>
      </div>

      <div className="flex md:justify-end">
        <Link
          to={`/admin/projects/${project.id}`}
          aria-label={`Inspect ${project.name}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Inspect
        </Link>
      </div>
    </div>
  );
}
