import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { Button, buttonVariants } from "~/components/ui/button";
import { HttpError } from "~/shared/api/api-fetch";

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof HttpError && error.status === 401;
}

export function SessionExpiredView({
  headingLevel = "h1",
}: Readonly<{ headingLevel?: "h1" | "h2" }>) {
  const location = useLocation();
  const redirectTo = location.pathname + location.search;

  return (
    <RouteErrorView
      status="401"
      title="Session expired"
      description="Your session has expired. Sign in again to continue."
      alert
      headingLevel={headingLevel}
      actions={
        <Link
          to={`/login?${new URLSearchParams({ redirectTo })}`}
          className={buttonVariants({ size: "lg", className: "px-4" })}
        >
          Sign in
        </Link>
      }
    />
  );
}

export interface RouteErrorViewProps {
  status?: string;
  title: string;
  description: string;
  alert?: boolean;
  headingLevel?: "h1" | "h2";
  onRetry?: () => void;
  retrying?: boolean;
  actions?: ReactNode;
  className?: string;
}

// Consistent error and recovery view shared across 404, 403 and 500 views.
export default function RouteErrorView({
  status,
  title,
  description,
  alert = false,
  headingLevel = "h1",
  onRetry,
  retrying = false,
  actions,
  className = "max-w-3xl",
}: Readonly<RouteErrorViewProps>) {
  const Heading = headingLevel;
  const headingClass =
    headingLevel === "h1" ? "type-headline" : "type-page-title";

  return (
    <section
      className={`@container flex flex-col items-start gap-4 ${className}`}
    >
      {status && (
        <p className="dotted-status">{status}</p>
      )}
      <Heading className={headingClass}>{title}</Heading>
      <p
        role={alert ? "alert" : undefined}
        className="max-w-[54ch] type-body text-muted-foreground"
      >
        {description}
      </p>
      {(onRetry || actions) && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {onRetry && (
            <Button
              type="button"
              size="lg"
              className="px-4"
              onClick={onRetry}
              disabled={retrying}
            >
              {retrying ? "Loading…" : "Try again"}
            </Button>
          )}
          {actions}
        </div>
      )}
    </section>
  );
}
