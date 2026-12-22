import {
  isRouteErrorResponse,
  useLocation,
  useRevalidator,
  useRouteError,
} from "react-router";
import { HttpError } from "~/shared/api/api-fetch";
import ErrorPage from "./error-page";
import type { Exit } from "./exit-key";

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof HttpError && error.status === 401;
}

export function SessionExpiredPage() {
  const location = useLocation();
  const redirectTo = location.pathname + location.search;

  return (
    <ErrorPage
      status="401"
      title="Session expired"
      description="Your session has expired. Sign in again to continue."
      alert
      exit={{
        label: "Sign in",
        href: `/login?${new URLSearchParams({ redirectTo })}`,
      }}
    />
  );
}

// Error boundary of a route that has nothing to show without its data: expired session, not found, or retry.
export default function RouteErrorPage({
  title,
  description,
  notFound,
}: Readonly<{
  title: string;
  description: string;
  notFound?: { title: string; description: string; exit: Exit };
}>) {
  const error = useRouteError();
  const revalidator = useRevalidator();
  const retrying = revalidator.state === "loading";

  if (isUnauthorizedError(error)) {
    return <SessionExpiredPage />;
  }
  if (notFound && isRouteErrorResponse(error) && error.status === 404) {
    return <ErrorPage status="404" {...notFound} />;
  }
  return (
    <ErrorPage
      status={error instanceof HttpError ? String(error.status) : "Error"}
      title={title}
      description={description}
      alert
      exit={{
        label: retrying ? "Loading…" : "Try again",
        onClick: () => void revalidator.revalidate(),
        disabled: retrying,
      }}
    />
  );
}
