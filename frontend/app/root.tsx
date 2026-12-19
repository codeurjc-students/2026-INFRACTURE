import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import Logo from "~/components/logo";
import RouteErrorView from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import { HttpError } from "~/shared/api/api-fetch";
import "./app.css";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    // Dark only for now. Without this class the app follows the system theme.
    <html lang="en" className="theme-dark">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function HydrateFallback() {
  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-12">
      <p role="status" className="type-body text-muted-foreground">
        Loading…
      </p>
    </main>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let status = "Error";
  let title = "Something broke";
  let details =
    "An unexpected error occurred. Try again or go back to the home page.";
  let alert = true;
  let retryable = true;
  let stack: string | undefined;

  const responseStatus = isRouteErrorResponse(error)
    ? error.status
    : error instanceof HttpError
      ? error.status
      : null;

  if (responseStatus === 404) {
    status = "404";
    title = "Page not found";
    details = "The requested page could not be found.";
    alert = false;
    retryable = false;
  } else if (responseStatus === 403) {
    status = "403";
    title = "Access denied";
    details = "You do not have permission to view this page.";
    retryable = false;
  } else if (responseStatus !== null) {
    status = String(responseStatus);
    if (isRouteErrorResponse(error) && error.statusText) {
      details = error.statusText;
    }
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  // Plain links and reload: this boundary can render outside the router.
  return (
    <main className="mx-auto flex min-h-svh max-w-5xl flex-col items-start justify-center gap-6 px-6 py-12">
      <a href="/" aria-label="Infracture home" className="text-foreground">
        <Logo className="h-6 w-auto" />
      </a>
      <RouteErrorView
        status={status}
        title={title}
        description={details}
        alert={alert}
        onRetry={retryable ? () => window.location.reload() : undefined}
        className="w-full max-w-3xl"
        actions={
          <>
            <a
              href="/"
              className={buttonVariants({
                variant: retryable ? "outline" : "default",
                size: "lg",
                className: "px-4",
              })}
            >
              Go to home
            </a>
            <a
              href="/discover"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className: "px-4",
              })}
            >
              Discover projects
            </a>
            {responseStatus === 404 && (
              <a
                href="/catalogue"
                className={buttonVariants({
                  variant: "outline",
                  size: "lg",
                  className: "px-4",
                })}
              >
                Component catalogue
              </a>
            )}
          </>
        }
      />
      {stack && (
        <pre className="w-full overflow-x-auto rounded-xl border bg-card p-4 font-mono type-small">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
