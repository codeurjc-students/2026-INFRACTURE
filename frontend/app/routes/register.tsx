import type { Route } from "./+types/register";
import { redirect, useNavigation } from "react-router";
import {
  getCurrentUser,
  login,
  register,
} from "~/features/auth/api/auth-service";
import AuthLayout from "~/features/auth/components/auth-layout";
import RegisterForm, {
  type RegisterFailure,
} from "~/features/auth/components/register-form";
import { registerFailure } from "~/features/auth/live-check";
import { HttpError } from "~/shared/api/api-fetch";

export function meta() {
  return [{ title: "Sign up | Infracture" }];
}

export async function clientLoader() {
  const user = await getCurrentUser().catch(() => null);
  if (user) {
    throw redirect("/");
  }
  return null;
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const form = await request.formData();
  const user = {
    username: String(form.get("username")),
    displayName: String(form.get("displayName")),
    email: String(form.get("email")),
    password: String(form.get("password")),
  };
  try {
    await register(user);
  } catch (error) {
    const failure: RegisterFailure =
      error instanceof HttpError &&
      (error.status === 400 || error.status === 409)
        ? registerFailure(error.message)
        : { error: "Something went wrong. Try again in a moment." };
    return failure;
  }
  try {
    await login(user.email, user.password);
  } catch {
    return redirect("/login");
  }
  return redirect("/account/verify-email");
}

export default function RegisterRoute({
  actionData,
}: Pick<Route.ComponentProps, "actionData">) {
  const navigation = useNavigation();

  return (
    <AuthLayout
      title="Sign up"
      failure={actionData}
      pending={navigation.state === "submitting"}
    >
      <RegisterForm
        failure={actionData}
        pending={navigation.state === "submitting"}
      />
    </AuthLayout>
  );
}
