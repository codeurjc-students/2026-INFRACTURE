import type { Route } from "./+types/private-layout";
import { Outlet, type ShouldRevalidateFunctionArgs } from "react-router";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { requireUser } from "~/features/auth/session";

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  return { user: await requireUser(request) };
}

// Keep the authenticated user across ordinary private navigations; re-check after actions
// or explicit revalidations on the current route.
export function shouldRevalidate({
  actionResult,
  currentUrl,
  formAction,
  nextUrl,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (currentUrl.pathname === "/account/confirm-email-change") {
    return true;
  }
  if (formAction || actionResult || currentUrl.pathname === nextUrl.pathname) {
    return defaultShouldRevalidate;
  }
  return false;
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
