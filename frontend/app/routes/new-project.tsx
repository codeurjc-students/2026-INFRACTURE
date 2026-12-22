import type { Route } from "./+types/new-project";
import { useState } from "react";
import { Link, redirect, useNavigation } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import {
  changeProjectVisibility,
  createProject,
} from "~/features/projects/api/project-service";
import {
  ComposerSheet,
  visibilityDetail,
  VisibilitySwitch,
} from "~/features/projects/components/composer-sheet";
import ProjectsBreadcrumb from "~/features/projects/components/projects-breadcrumb";
import {
  detailsErrorMessage,
  readDetailsForm,
} from "~/features/projects/details-form-data";
import type { ProjectVisibility } from "~/features/projects/model/ProjectDTO";

export function meta() {
  return [{ title: "New project | Infracture" }];
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const formData = await request.formData();
  const { details, nameError } = readDetailsForm(formData, "project");
  if (nameError) {
    return { nameError };
  }
  const visibility: ProjectVisibility =
    formData.get("visibility") === "PUBLIC" ? "PUBLIC" : "PRIVATE";

  let created;
  try {
    created = await createProject(details);
  } catch (error) {
    return { error: detailsErrorMessage(error) };
  }

  // Projects start private in the API; apply optional immediate publication without losing creation.
  if (visibility === "PUBLIC") {
    try {
      await changeProjectVisibility(String(created.id), "PUBLIC");
    } catch {
      // Open the created project where it remains Private and can be published from the visibility menu.
    }
  }

  return redirect(`/projects/${created.id}`);
}

export default function NewProjectRoute({
  actionData,
}: Pick<Route.ComponentProps, "actionData">) {
  const navigation = useNavigation();
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");

  return (
    <ComposerSheet
      {...actionData}
      stacked
      breadcrumb={<ProjectsBreadcrumb current="New project" />}
      placeholderTitle="New project"
      subtitle="Keep together the scenarios you want to run and compare."
      namePlaceholder="Cache lab"
      descriptionPlaceholder="Compare direct database reads against a Redis cache under load."
      errorTitle="Could not create the project"
      submitLabel="Create project"
      pendingLabel="Creating…"
      pending={navigation.state === "submitting"}
      barStart={
        <VisibilitySwitch value={visibility} onChange={setVisibility} />
      }
      footnote={visibilityDetail(visibility)}
      cancel={
        <Link
          to="/projects"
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
