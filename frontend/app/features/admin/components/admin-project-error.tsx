import {
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import RouteErrorView, {
  isUnauthorizedError,
  SessionExpiredView,
} from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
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
      <RouteErrorView
        status="403"
        title="Administrator access required"
        description={message}
        alert
        headingLevel="h2"
        actions={
          <>
            <Link
              to="/projects"
              className={buttonVariants({ variant: "outline" })}
            >
              Back to projects
            </Link>
            <Link
              to="/discover"
              className={buttonVariants({ variant: "outline" })}
            >
              Discover projects
            </Link>
          </>
        }
      />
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

  if (isUnauthorizedError(error)) {
    return (
      <DetailsPage>
        <SessionExpiredView />
      </DetailsPage>
    );
  }

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <DetailsPage>
        <RouteErrorView
          status="404"
          title={`${subject} not found`}
          description="It does not exist or has already been removed."
          actions={
            <Link
              to="/admin/projects"
              className={buttonVariants({ size: "lg", className: "px-4" })}
            >
              Back to project administration
            </Link>
          }
        />
      </DetailsPage>
    );
  }

  return (
    <DetailsPage>
      <RouteErrorView
        title={`${subject} unavailable`}
        description={`This ${subject.toLowerCase()} could not be loaded. Try again in a moment.`}
        alert
        onRetry={() => revalidator.revalidate()}
        retrying={revalidator.state === "loading"}
        actions={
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
        }
      />
    </DetailsPage>
  );
}
