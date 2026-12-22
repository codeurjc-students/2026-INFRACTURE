import type { Route } from "./+types/login";
import { redirect, useNavigation } from "react-router";
import { getCurrentUser, login } from "~/features/auth/api/auth-service";
import AuthLayout from "~/features/auth/components/auth-layout";
import LoginForm, {
  type LoginFailure,
} from "~/features/auth/components/login-form";
import { safeRedirect } from "~/features/auth/session";
import { HttpError } from "~/shared/api/api-fetch";

export function meta() {
  return [{ title: "Sign in | Infracture" }];
}

function nextPage(request: Request) {
  return safeRedirect(new URL(request.url).searchParams.get("redirectTo"));
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const user = await getCurrentUser().catch(() => null);
  if (user) {
    throw redirect(nextPage(request));
  }
  return null;
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const form = await request.formData();
  try {
    await login(String(form.get("email")), String(form.get("password")));
  } catch (error) {
    const failure: LoginFailure =
      error instanceof HttpError && error.status === 401
        ? {
            fields: {
              email: "",
              password: "That email and password don't match.",
            },
          }
        : { error: "Something went wrong. Try again in a moment." };
    return failure;
  }
  return redirect(nextPage(request));
}

export default function LoginRoute({
  actionData,
}: Pick<Route.ComponentProps, "actionData">) {
  const navigation = useNavigation();

  return (
    <AuthLayout
      title="Sign in"
      failure={actionData}
      pending={navigation.state === "submitting"}
    >
      <LoginForm
        failure={actionData}
        pending={navigation.state === "submitting"}
      />
    </AuthLayout>
  );
}
