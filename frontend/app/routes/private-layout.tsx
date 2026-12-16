import type { Route } from "./+types/private-layout";
import { Link, Outlet, useRevalidator, useRouteError } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorView from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import { requireUser } from "~/features/auth/session";
import { HttpError } from "~/shared/api/api-fetch";

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  return { user: await requireUser(request) };
}

export function ErrorBoundary() {
  const error = useRouteError();
  const revalidator = useRevalidator();

  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="pt-8 sm:pt-14">
          <RouteErrorView
            status={
              error instanceof HttpError && error.status >= 500
                ? String(error.status)
                : "Error"
            }
            title="Page unavailable"
            description="This page could not be loaded right now. Try again in a moment."
            alert
            onRetry={() => revalidator.revalidate()}
            retrying={revalidator.state === "loading"}
            actions={
              <>
                <Link
                  to="/"
                  className={buttonVariants({
                    variant: "outline",
                    size: "lg",
                    className: "px-4",
                  })}
                >
                  Go to home
                </Link>
                <Link
                  to="/discover"
                  className={buttonVariants({
                    variant: "outline",
                    size: "lg",
                    className: "px-4",
                  })}
                >
                  Discover projects
                </Link>
              </>
            }
          />
        </main>
      </div>
    </div>
  );
}

export default function PrivateLayout() {
  return <Outlet />;
}
