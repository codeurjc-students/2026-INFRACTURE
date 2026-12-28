import type { Route } from "./+types/confirm-email-change";
import { CircleAlertIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link, redirect, useLocation, useNavigate } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import {
  cancelEmailChange,
  confirmEmailChange,
  getEmailChangeStatus,
  resendEmailChangeCode,
} from "~/features/auth/api/auth-service";
import AuthLayout from "~/features/auth/components/auth-layout";
import VerificationCodePanel from "~/features/auth/components/verification-code-panel";
import { HttpError } from "~/shared/api/api-fetch";

export function meta() {
  return [{ title: "Confirm new email | Infracture" }];
}

export async function clientLoader() {
  const status = await getEmailChangeStatus();
  if (!status.pendingEmail) {
    throw redirect("/account/settings");
  }
  return { status };
}

export default function ConfirmEmailChangeRoute({
  loaderData,
}: Readonly<Pick<Route.ComponentProps, "loaderData">>) {
  const { status } = loaderData;
  const pendingEmail = status.pendingEmail!;
  const navigate = useNavigate();
  const location = useLocation();

  const [failure, setFailure] = useState<object>();
  const [pending, setPending] = useState(false);
  const [confirmBusyOrDone, setConfirmBusyOrDone] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);

  const conflictRef = useRef<HTMLDivElement>(null);

  // Move focus onto the terminal 409 message once the OTP input unmounts so keyboard focus never drops to body.
  useLayoutEffect(() => {
    if (conflictError) {
      conflictRef.current?.focus();
    }
  }, [conflictError]);

  async function handleSubmitCode(code: string) {
    setCancelError(null);
    setConfirmBusyOrDone(true);
    try {
      await confirmEmailChange(code);
    } catch (error) {
      setConfirmBusyOrDone(false);
      // On 400, check whether the 3rd failed attempt or 10-minute expiry just closed the pending change
      // so the user transitions immediately to the terminal message instead of seeing dead resend/OTP actions.
      if (error instanceof HttpError && error.status === 400) {
        try {
          const latest = await getEmailChangeStatus();
          if (!latest.pendingEmail) {
            throw new HttpError(409, "This email change has ended");
          }
        } catch (statusError) {
          if (statusError instanceof HttpError && statusError.status === 409) {
            throw statusError;
          }
        }
      }
      throw error;
    }
  }

  function handleConflict(error: HttpError) {
    setConfirmBusyOrDone(false);
    setCancelError(null);
    setConflictError(error.message);
    setFailure({ conflict: Date.now() });
  }

  async function handleCancel() {
    if (confirmBusyOrDone || cancelling) {
      return;
    }
    setCancelling(true);
    setCancelError(null);
    try {
      await cancelEmailChange();
      navigate("/account/settings", {
        replace: true,
        state: { emailChangeCancelled: true },
      });
    } catch (error) {
      setCancelling(false);
      if (error instanceof HttpError && error.status === 401) {
        const target = `${location.pathname}${location.search}`;
        navigate(`/login?${new URLSearchParams({ redirectTo: target })}`, {
          replace: true,
        });
        return;
      }
      setCancelError("Could not cancel the email change. Try again in a moment.");
      setFailure({ cancel: Date.now() });
    }
  }

  return (
    <AuthLayout title="Confirm email" failure={failure} pending={pending}>
      {conflictError ? (
        <div
          ref={conflictRef}
          tabIndex={-1}
          role="alert"
          className="verify-code outline-none"
          data-variant="valley"
        >
          <span className="verify-status-line">
            <CircleAlertIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-destructive"
            />
            <span>
              <strong>{conflictError}</strong>
            </span>
          </span>
          <p className="verify-subtitle">
            This email change has expired or is no longer pending. Check your
            email or start again in Settings.
          </p>
          <Link
            to="/account/settings"
            className={buttonVariants({
              size: "lg",
              className: "h-11 px-5 no-underline",
            })}
          >
            Back to settings
          </Link>
        </div>
      ) : (
        <>
          <VerificationCodePanel
            email={pendingEmail}
            initialStatus={status}
            variant="valley"
            submitCode={handleSubmitCode}
            requestCode={resendEmailChangeCode}
            onConflict={handleConflict}
            onFailureChange={setFailure}
            onPendingChange={setPending}
            onVerified={() =>
              navigate("/account/settings", {
                replace: true,
                state: { emailChanged: true },
              })
            }
            copy={{
              label: "Confirmation code",
              subtitle: (
                <>
                  We sent a 6-digit code to <strong>{pendingEmail}</strong>.
                  Your current email stays active until you confirm.
                </>
              ),
              successLabel: "Email changed",
            }}
            secondaryAction={
              <button
                type="button"
                className="verify-link"
                data-quiet="true"
                disabled={confirmBusyOrDone || cancelling}
                onClick={handleCancel}
              >
                {cancelling ? "Cancelling…" : "Cancel change"}
              </button>
            }
          />
          {cancelError && (
            <p
              role="alert"
              className="mt-3 flex items-center justify-center gap-2 type-small text-muted-foreground"
            >
              <CircleAlertIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-destructive"
              />
              <strong className="font-medium text-foreground">
                {cancelError}
              </strong>
            </p>
          )}
        </>
      )}
    </AuthLayout>
  );
}
