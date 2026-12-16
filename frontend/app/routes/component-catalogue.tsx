import type { Route } from "./+types/component-catalogue";
import { Link, useRevalidator } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorView from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import { getComponentTemplates } from "~/features/component-catalogue/api/component-template-service";
import ComponentCatalogue from "~/features/component-catalogue/components/component-catalogue";

export function meta() {
  return [
    { title: "Component catalogue | Infracture" },
    {
      name: "description",
      content: "Explore the infrastructure components available in Infracture.",
    },
  ];
}

export async function clientLoader() {
  const componentTemplates = await getComponentTemplates();
  return { componentTemplates };
}

function CataloguePage({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="pt-8 sm:pt-14">{children}</main>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const revalidator = useRevalidator();

  return (
    <CataloguePage>
      <RouteErrorView
        title="Component catalogue unavailable"
        description="The catalogue could not be loaded. Please try again."
        alert
        onRetry={() => revalidator.revalidate()}
        retrying={revalidator.state === "loading"}
        actions={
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
        }
      />
    </CataloguePage>
  );
}

export default function ComponentCatalogueRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  return (
    <CataloguePage>
      <ComponentCatalogue initialPage={loaderData.componentTemplates} />
    </CataloguePage>
  );
}
