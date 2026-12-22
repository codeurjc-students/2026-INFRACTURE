import type { Route } from "./+types/new-scenario";
import { Link, redirect, useNavigation } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { getProject } from "~/features/projects/api/project-service";
import { createScenario } from "~/features/projects/api/scenario-service";
import { ComposerSheet } from "~/features/projects/components/composer-sheet";
import {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import EmptyCanvas from "~/features/projects/components/empty-canvas";
import ProjectsBreadcrumb from "~/features/projects/components/projects-breadcrumb";
import {
  detailsErrorMessage,
  readDetailsForm,
} from "~/features/projects/details-form-data";

export function meta() {
  return [{ title: "New scenario | Infracture" }];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  return { project: await loadOrNotFound(getProject(params.projectId)) };
}

export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs) {
  const { details, nameError } = readDetailsForm(
    await request.formData(),
    "scenario",
  );
  if (nameError) {
    return { nameError };
  }
  try {
    const created = await createScenario(params.projectId, details);
    return redirect(`/projects/${params.projectId}/scenarios/${created.id}`);
  } catch (error) {
    return { error: detailsErrorMessage(error) };
  }
}

export function ErrorBoundary() {
  return <DetailsError subject="Project" />;
}

export default function NewScenarioRoute({
  loaderData,
  actionData,
}: Pick<Route.ComponentProps, "loaderData" | "actionData">) {
  const { project } = loaderData;
  const navigation = useNavigation();

  return (
    <ComposerSheet
      {...actionData}
      breadcrumb={
        <ProjectsBreadcrumb project={project} current="New scenario" />
      }
      placeholderTitle="New scenario"
      subtitle="It starts empty. You design its graph next."
      headMark={<EmptyCanvas className="composer-head-mark" />}
      namePlaceholder="Cold cache"
      descriptionPlaceholder="Start with an empty Redis instance and measure latency as traffic warms it up."
      errorTitle="Could not create the scenario"
      submitLabel="Create scenario"
      pendingLabel="Creating…"
      pending={navigation.state === "submitting"}
      barStart={
        <span className="composer-bar-note">In {project.name}</span>
      }
      cancel={
        <Link
          to={`/projects/${project.id}`}
          className={buttonVariants({
            variant: "ghost",
            className: "composer-cancel px-3 text-muted-foreground",
          })}
        >
          Cancel
        </Link>
      }
    />
  );
}
