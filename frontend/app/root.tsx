import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import ErrorPage from "~/features/error-page/error-page";
import { HttpError } from "~/shared/api/api-fetch";
import "./app.css";

export const links: Route.LinksFunction = () => [
  // Without "sizes", Chrome can choose the .ico over the SVG.
  { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
];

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

  return (
    <ErrorPage
      status={status}
      title={title}
      description={details}
      alert={alert}
      exit={
        retryable
          ? { label: "Try again", onClick: () => window.location.reload() }
          : { label: "Go home", href: "/" }
      }
    >
      {stack && (
        <pre className="overflow-x-auto border-t bg-card p-4 font-mono type-small">
          <code>{stack}</code>
        </pre>
      )}
    </ErrorPage>
  );
}
