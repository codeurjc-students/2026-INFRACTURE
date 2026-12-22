import ErrorPage from "~/features/error-page/error-page";
import RouteErrorPage from "~/features/error-page/route-error-page";

export function AdminForbidden({ description }: { description: string }) {
  return (
    <ErrorPage
      status="403"
      title="Administrator access required"
      description={description}
      alert
      exit={{ label: "Back to projects", href: "/projects" }}
    />
  );
}

export function AdminDetailsError({
  subject,
}: {
  subject: "Project" | "Scenario";
}) {
  return (
    <RouteErrorPage
      title={`${subject} unavailable`}
      description={`This ${subject.toLowerCase()} could not be loaded. Try again in a moment.`}
      notFound={{
        title: `${subject} not found`,
        description: "It does not exist or has already been removed.",
        exit: {
          label: "Back to project administration",
          href: "/admin/projects",
        },
      }}
    />
  );
}
