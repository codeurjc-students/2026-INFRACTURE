import type { Route } from "./+types/verify-email";
import { useState } from "react";
import { Link, redirect, useNavigate, useRouteLoaderData } from "react-router";
import { getEmailVerificationStatus } from "~/features/auth/api/auth-service";
import AuthLayout from "~/features/auth/components/auth-layout";
import VerificationCodePanel from "~/features/auth/components/verification-code-panel";
import type { clientLoader as privateLoader } from "./private-layout";

export function meta() {
  return [{ title: "Verify email | Infracture" }];
}

export async function clientLoader() {
  const status = await getEmailVerificationStatus();
  if (status.emailVerified) {
    throw redirect("/");
  }
  return { status };
}

export default function VerifyEmailRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { user } = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )!;
  const navigate = useNavigate();
  const [failure, setFailure] = useState<object>();
  const [pending, setPending] = useState(false);

  return (
    <AuthLayout title="Verify email" failure={failure} pending={pending}>
      <VerificationCodePanel
        email={user.email}
        initialStatus={loaderData.status}
        variant="valley"
        onFailureChange={setFailure}
        onPendingChange={setPending}
        onVerified={() => navigate("/", { replace: true })}
        secondaryAction={
          <Link to="/" className="verify-link" data-quiet="true">
            Verify later
          </Link>
        }
      />
      <p className="recovery-note text-center">
        Until you verify it, you can&apos;t reset a forgotten password.
      </p>
    </AuthLayout>
  );
}
