import type { ShouldRevalidateFunctionArgs } from "react-router";
import { Outlet } from "react-router";
import { getCurrentUser } from "~/features/auth/api/auth-service";

export async function clientLoader() {
  const user = await getCurrentUser().catch(() => null);
  return { user };
}

// Avoid repeating the session check on GET navigations (such as Discover search or sort).
export function shouldRevalidate({
  formMethod,
}: ShouldRevalidateFunctionArgs) {
  return formMethod != null && formMethod.toUpperCase() !== "GET";
}

export default function PublicLayout() {
  return <Outlet />;
}
