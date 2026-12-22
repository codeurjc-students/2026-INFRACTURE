import type { ReactNode } from "react";
import { data } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorPage from "~/features/error-page/route-error-page";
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

// Error boundary of a project, scenario or execution page.
export function DetailsError({
  subject,
}: {
  subject: "Project" | "Scenario" | "Execution";
}) {
  return (
    <RouteErrorPage
      title={`${subject} unavailable`}
      description={`This ${subject.toLowerCase()} could not be loaded. Try again in a moment.`}
      notFound={{
        title: `${subject} not found`,
        description: "It does not exist, or it belongs to another account.",
        exit:
          subject === "Execution"
            ? { label: "Back to history", href: "/history" }
            : { label: "Go to your projects", href: "/projects" },
      }}
    />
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
