import {
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import { Button, buttonVariants } from "~/components/ui/button";
import DetailsPage from "~/features/projects/components/details-page";
import AdminPage from "./admin-page";

export function AdminForbiddenSection({
  title,
  description,
  message,
}: {
  title: string;
  description: string;
  message: string;
}) {
  return (
    <AdminPage title={title} description={description} showNav={false}>
      <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h2 className="type-page-title">Administrator access required</h2>
        <p
          role="alert"
          className="max-w-[52ch] type-body text-muted-foreground"
        >
          {message}
        </p>
        <Link
          to="/projects"
          className={buttonVariants({ variant: "outline" })}
        >
          Back to projects
        </Link>
      </section>
    </AdminPage>
  );
}

export function AdminDetailsError({
  subject,
}: {
  subject: "Project" | "Scenario";
}) {
  const error = useRouteError();
  const revalidator = useRevalidator();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <DetailsPage>
        <div className="flex max-w-3xl flex-col items-start gap-6">
          <h1 className="type-headline">{`${subject} not found`}</h1>
          <p className="type-title text-muted-foreground">
            It does not exist or has already been removed.
          </p>
          <Link
            to="/admin/projects"
            className={buttonVariants({ size: "lg", className: "px-4" })}
          >
            Back to project administration
          </Link>
        </div>
      </DetailsPage>
    );
  }

  return (
    <DetailsPage>
      <section className="flex max-w-3xl flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h1 className="type-page-title">{`${subject} unavailable`}</h1>
        <p role="alert" className="type-body text-muted-foreground">
          {`This ${subject.toLowerCase()} could not be loaded. Try again in a moment.`}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            size="lg"
            className="px-4"
            onClick={() => revalidator.revalidate()}
            disabled={revalidator.state === "loading"}
          >
            {revalidator.state === "loading" ? "Loading…" : "Try again"}
          </Button>
          <Link
            to="/admin/projects"
            className={buttonVariants({
              variant: "outline",
              size: "lg",
              className: "px-4",
            })}
          >
            Back to project administration
          </Link>
        </div>
      </section>
    </DetailsPage>
  );
}
