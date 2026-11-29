import type { Route } from "./+types/discover";
import { useRevalidator } from "react-router";
import AppHeader from "~/components/app-header";
import { Button } from "~/components/ui/button";
import { getPublicProjects } from "~/features/projects/api/project-service";
import PublicProjectBrowser, {
  parsePublicProjectSort,
} from "~/features/projects/components/public-project-browser";

export function meta() {
  return [
    { title: "Discover | Infracture" },
    {
      name: "description",
      content: "Browse published architecture projects in Infracture.",
    },
  ];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const sort = parsePublicProjectSort(url.searchParams.get("sort"));
  const projects = await getPublicProjects({ page: 0, q, sort });
  return { projects, q, sort };
}

function DiscoverPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main>
          <section className="flex flex-col gap-4 pt-8 pb-7 sm:pt-14 sm:pb-10">
            <h1 className="type-headline">Discover</h1>
            <p className="max-w-[54ch] type-title text-muted-foreground">
              Explore projects published by active accounts. Public projects are
              read-only and never expose private account data or execution
              history.
            </p>
          </section>
          {children}
        </main>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const revalidator = useRevalidator();

  return (
    <DiscoverPage>
      <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h2 className="type-page-title">Public projects unavailable</h2>
        <p
          role="alert"
          className="max-w-[52ch] type-body text-muted-foreground"
        >
          Published projects could not be loaded. Try again in a moment.
        </p>
        <Button
          type="button"
          size="lg"
          className="px-4"
          onClick={() => revalidator.revalidate()}
          disabled={revalidator.state === "loading"}
        >
          {revalidator.state === "loading" ? "Loading…" : "Try again"}
        </Button>
      </section>
    </DiscoverPage>
  );
}

export default function DiscoverRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projects, q, sort } = loaderData;

  return (
    <DiscoverPage>
      <PublicProjectBrowser
        basePath="/discover"
        q={q}
        sort={sort}
        projects={projects}
        loadPage={(page) => getPublicProjects({ page, q, sort })}
        searchId="discover-search"
        searchLabel="Search projects"
        emptyDescription="Published projects from active accounts will appear here."
      />
    </DiscoverPage>
  );
}
