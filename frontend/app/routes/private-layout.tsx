import type { Route } from "./+types/private-layout";
import { Outlet } from "react-router";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { requireUser } from "~/features/auth/session";

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  return { user: await requireUser(request) };
}

export function ErrorBoundary() {
  return (
    <RouteErrorPage
      title="Page unavailable"
      description="This page could not be loaded right now. Try again in a moment."
    />
  );
}

export default function PrivateLayout() {
  return <Outlet />;
}
