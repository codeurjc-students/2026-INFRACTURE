import type { Route } from "./+types/admin-catalogue";
import { Link, useRevalidator } from "react-router";
import { Button, buttonVariants } from "~/components/ui/button";
import { getAdminComponentTemplates } from "~/features/admin/api/admin-catalogue-service";
import AdminPage from "~/features/admin/components/admin-page";
import AdminTemplateRow from "~/features/admin/components/admin-template-row";
import { requireUser } from "~/features/auth/session";
import { HttpError } from "~/shared/api/api-fetch";

export function meta() {
  return [{ title: "Catalogue administration | Infracture" }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const currentUser = await requireUser(request);
  if (currentUser.role !== "ADMIN") {
    return { forbidden: true as const };
  }
  try {
    const templates = await getAdminComponentTemplates();
    return {
      forbidden: false as const,
      templates,
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) {
      return { forbidden: true as const };
    }
    throw error;
  }
}

function AdminCataloguePage({
  children,
  showNav = true,
}: {
  children: React.ReactNode;
  showNav?: boolean;
}) {
  return (
    <AdminPage
      title="Catalogue administration"
      description="Manage the system component catalogue. Rename templates or disable them to block new nodes and Run while preserving existing saved scenarios and history."
      showNav={showNav}
    >
      {children}
    </AdminPage>
  );
}

export function ErrorBoundary() {
  const revalidator = useRevalidator();

  return (
    <AdminCataloguePage>
      <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h2 className="type-page-title">Catalogue unavailable</h2>
        <p
          role="alert"
          className="max-w-[52ch] type-body text-muted-foreground"
        >
          Catalogue administration could not be loaded. Try again in a moment.
        </p>
        <Button
          type="button"
          size="lg"
          className="px-4"
          onClick={() => revalidator.revalidate()}
          disabled={revalidator.state === "loading"}
        >
          {revalidator.state === "loading" ? "Loading…" : "Try again"}
        </Button>
      </section>
    </AdminCataloguePage>
  );
}

export default function AdminCatalogueRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  if (loaderData.forbidden) {
    return (
      <AdminCataloguePage showNav={false}>
        <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">Administrator access required</h2>
          <p
            role="alert"
            className="max-w-[52ch] type-body text-muted-foreground"
          >
            You do not have permission to access catalogue administration.
          </p>
          <Link
            to="/projects"
            className={buttonVariants({ variant: "outline" })}
          >
            Back to projects
          </Link>
        </section>
      </AdminCataloguePage>
    );
  }

  const { templates } = loaderData;

  return (
    <AdminCataloguePage>
      {templates.length === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">No component templates</h2>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            The system catalogue has no templates configured yet.
          </p>
        </section>
      ) : (
        <div>
          <div
            aria-hidden="true"
            className="hidden items-center gap-4 rounded-t-xl border border-b-0 bg-muted/40 px-5 py-2.5 type-caption font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,1.2fr)_10rem_minmax(0,1.1fr)_9.5rem]"
          >
            <span>Template</span>
            <span>Type &amp; status</span>
            <span>Initial defaults</span>
            <span className="sr-only">Actions</span>
          </div>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card md:rounded-t-none">
            {templates.map((template) => (
              <li key={template.key}>
                <AdminTemplateRow initialTemplate={template} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </AdminCataloguePage>
  );
}
