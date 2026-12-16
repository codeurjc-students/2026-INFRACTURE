import { Link, useRouteLoaderData } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorView from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import type { clientLoader as publicLoader } from "./public-layout";

export function meta() {
  return [{ title: "Page not found | Infracture" }];
}

export default function NotFoundRoute() {
  const user = useRouteLoaderData<typeof publicLoader>(
    "routes/public-layout",
  )?.user;

  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="pt-8 sm:pt-14">
          <RouteErrorView
            status="404"
            title="Page not found"
            description="The requested page could not be found."
            actions={
              <>
                <Link
                  to="/"
                  className={buttonVariants({ size: "lg", className: "px-4" })}
                >
                  Go to home
                </Link>
                {user && (
                  <Link
                    to="/projects"
                    className={buttonVariants({
                      variant: "outline",
                      size: "lg",
                      className: "px-4",
                    })}
                  >
                    Open your projects
                  </Link>
                )}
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
                <Link
                  to="/catalogue"
                  className={buttonVariants({
                    variant: "outline",
                    size: "lg",
                    className: "px-4",
                  })}
                >
                  Component catalogue
                </Link>
              </>
            }
          />
        </main>
      </div>
    </div>
  );
}
