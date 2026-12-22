import ErrorPage from "~/features/error-page/error-page";

export function meta() {
  return [{ title: "Page not found | Infracture" }];
}

export default function NotFoundRoute() {
  return (
    <ErrorPage
      status="404"
      title="Page not found"
      description="The requested page could not be found."
      exit={{ label: "Go home", href: "/" }}
    />
  );
}
