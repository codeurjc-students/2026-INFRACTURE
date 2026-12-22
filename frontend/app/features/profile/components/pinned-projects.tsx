import ProjectCard from "~/features/projects/components/project-card";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";

export default function PinnedProjects({
  projects,
  own = false,
}: Readonly<{ projects: ProjectDTO[]; own?: boolean }>) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
      {projects.map((project) => (
        <li key={project.id}>
          <ProjectCard project={project} own={own} />
        </li>
      ))}
    </ul>
  );
}
