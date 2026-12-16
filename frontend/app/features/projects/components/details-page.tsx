import type { ReactNode } from "react";
import {
  data,
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorView, {
  isUnauthorizedError,
  SessionExpiredView,
} from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import { HttpError } from "~/shared/api/api-fetch";

export default function DetailsPage({
  breadcrumb,
  children,
}: {
  breadcrumb?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="flex flex-col gap-6 pt-8">
          {breadcrumb}
          {children}
        </main>
      </div>
    </div>
  );
}

// Error boundary body for a project, scenario or execution page: not found (404/400), expired session (401), or retry.
export function DetailsError({
  subject,
}: {
  subject: "Project" | "Scenario" | "Execution";
}) {
  const error = useRouteError();
  const revalidator = useRevalidator();
  const backTo = subject === "Execution" ? "/history" : "/projects";
  const backLabel =
    subject === "Execution" ? "Back to history" : "Go to your projects";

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
          description="It does not exist, or it belongs to another account."
          actions={
            <Link
              to={backTo}
              className={buttonVariants({ size: "lg", className: "px-4" })}
            >
              {backLabel}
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
            to={backTo}
            className={buttonVariants({
              variant: "outline",
              size: "lg",
              className: "px-4",
            })}
          >
            {backLabel}
          </Link>
        }
      />
    </DetailsPage>
  );
}

// A missing, foreign or malformed id becomes the 404 that DetailsError shows.
export async function loadOrNotFound<T>(load: Promise<T>) {
  try {
    return await load;
  } catch (error) {
    if (
      error instanceof HttpError &&
      (error.status === 404 || error.status === 400)
    ) {
      throw data(null, { status: 404 });
    }
    throw error;
  }
}
