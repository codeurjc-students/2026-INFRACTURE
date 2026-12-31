import { useState } from "react";
import { redirect } from "react-router";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import AuthLayout from "~/features/auth/components/auth-layout";
import ForgotPasswordFlow, {
  recoveryStepTitle,
  type RecoveryStep,
} from "~/features/auth/components/forgot-password-flow";

export function meta() {
  return [{ title: "Reset password | Infracture" }];
}

export async function clientLoader() {
  const user = await getCurrentUser().catch(() => null);
  if (user) {
    throw redirect("/");
  }
  return null;
}

export default function ForgotPasswordRoute() {
  const [step, setStep] = useState<RecoveryStep>("email");
  const [failure, setFailure] = useState<object>();
  const [pending, setPending] = useState(false);

  return (
    <AuthLayout
      title={recoveryStepTitle(step)}
      failure={failure}
      pending={pending}
    >
      <ForgotPasswordFlow
        step={step}
        onStepChange={setStep}
        onFailureChange={setFailure}
        onPendingChange={setPending}
      />
    </AuthLayout>
  );
}
