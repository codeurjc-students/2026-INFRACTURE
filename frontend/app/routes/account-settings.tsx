import {
  ChevronLeftIcon,
  CircleCheckIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  useRevalidator,
  useRouteLoaderData,
} from "react-router";
import AppHeader from "~/components/app-header";
import Notice from "~/components/notice";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { accountAction } from "~/features/auth/account-action";
import { getEmailVerificationStatus } from "~/features/auth/api/auth-service";
import AccountForm from "~/features/auth/components/account-form";
import PasswordInput from "~/features/auth/components/password-input";
import SettingsRow from "~/features/auth/components/settings-row";
import VerificationCodePanel from "~/features/auth/components/verification-code-panel";
import type { EmailVerificationStatusDTO } from "~/features/auth/model/EmailVerificationStatusDTO";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import type { clientLoader as privateLoader } from "./private-layout";

export function meta() {
  return [{ title: "Settings | Infracture" }];
}

export const clientAction = accountAction;

function CurrentPassword({
  id,
  autoFocus,
}: Readonly<{ id: string; autoFocus?: boolean }>) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>Current password</FieldLabel>
      <PasswordInput
        id={id}
        name="currentPassword"
        autoComplete="current-password"
        autoFocus={autoFocus}
        required
      />
    </Field>
  );
}

function EmailSettingsSection({ user }: Readonly<{ user: UserDTO }>) {
  const titleId = useId();
  const revalidator = useRevalidator();
  const [mode, setMode] = useState<
    "closed" | "change" | "verify" | "changed" | "verified" | "cancelled"
  >("closed");
  const [lastTrigger, setLastTrigger] = useState<"change" | "verify">("change");
  const [verificationStatus, setVerificationStatus] =
    useState<EmailVerificationStatusDTO | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const changeTriggerRef = useRef<HTMLButtonElement>(null);
  const verifyTriggerRef = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    if (mode === "cancelled") {
      if (lastTrigger === "verify" && verifyTriggerRef.current) {
        verifyTriggerRef.current.focus();
      } else {
        changeTriggerRef.current?.focus();
      }
    } else if (mode === "changed" || mode === "verified") {
      statusRef.current?.focus();
    }
  }, [mode, lastTrigger]);

  async function openVerification() {
    setLastTrigger("verify");
    setLoadError(null);
    setLoadingStatus(true);
    try {
      const status = await getEmailVerificationStatus();
      if (status.emailVerified) {
        revalidator.revalidate();
        setMode("verified");
        return;
      }
      setVerificationStatus(status);
      setMode("verify");
    } catch {
      setLoadError("Could not load verification status. Try again in a moment.");
    } finally {
      setLoadingStatus(false);
    }
  }

  return (
    <section aria-labelledby={titleId} className="border-t py-7">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-[1_1_10rem] flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 id={titleId} className="type-title">
              Email
            </h2>
            {!user.emailVerified && (
              <span className="inline-flex items-center gap-1.5 type-small font-medium text-degraded-text">
                <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
                Not verified
              </span>
            )}
          </div>
          <p className="max-w-[56ch] type-body text-muted-foreground [overflow-wrap:anywhere]">
            {user.email}
          </p>
          {(mode === "changed" || mode === "verified") && (
            <p
              ref={statusRef}
              role="status"
              tabIndex={-1}
              className="enter-soft flex items-center gap-1.5 pt-1 type-body outline-none"
            >
              <CircleCheckIcon
                aria-hidden="true"
                className="size-4 text-healthy-text"
              />
              {mode === "verified" ? "Email verified" : "Email changed"}
            </p>
          )}
        </div>
        {mode !== "change" && mode !== "verify" && (
          <div className="flex flex-wrap items-center gap-2">
            {!user.emailVerified && (
              <Button
                ref={verifyTriggerRef}
                type="button"
                size="lg"
                disabled={loadingStatus}
                onClick={openVerification}
                className="h-11 px-4 sm:h-10"
              >
                {loadingStatus ? (
                  <>
                    <Spinner className="size-4" />
                    Loading…
                  </>
                ) : (
                  "Verify email"
                )}
              </Button>
            )}
            <Button
              ref={changeTriggerRef}
              variant="outline"
              size="lg"
              aria-label="Change email"
              onClick={() => {
                setLastTrigger("change");
                setLoadError(null);
                setMode("change");
              }}
              className="h-11 px-4 sm:h-10"
            >
              Change
            </Button>
          </div>
        )}
      </div>

      {loadError && (
        <div className="pt-4">
          <Notice title={loadError} />
        </div>
      )}

      {mode === "verify" && verificationStatus && (
        <div className="mt-6 max-w-md rounded-lg border bg-card p-5">
          <VerificationCodePanel
            email={user.email}
            initialStatus={verificationStatus}
            variant="inline"
            onVerified={() => {
              setVerificationStatus(null);
              setMode("verified");
              revalidator.revalidate();
            }}
            secondaryAction={
              <button
                type="button"
                className="verify-link"
                data-quiet="true"
                onClick={() => {
                  setVerificationStatus(null);
                  setMode("cancelled");
                }}
              >
                Cancel
              </button>
            }
          />
        </div>
      )}

      {mode === "change" && (
        <div className="max-w-md pt-6">
          <AccountForm
            intent="email"
            submitLabel="Save email"
            pendingLabel="Saving…"
            onSaved={() => setMode("changed")}
            onCancel={() => setMode("cancelled")}
          >
            <Field>
              <FieldLabel htmlFor="account-email">New email</FieldLabel>
              <Input
                id="account-email"
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                aria-describedby="account-email-help"
                autoFocus
                required
              />
              <FieldDescription id="account-email-help">
                You sign in with it. Your other devices are signed out.
              </FieldDescription>
            </Field>
            <CurrentPassword id="account-email-password" />
          </AccountForm>
        </div>
      )}
    </section>
  );
}

export default function AccountSettingsRoute() {
  const { user } = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )!;

  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
        <main className="pt-8 sm:pt-12">
          <Link
            to="/account"
            className="inline-flex items-center gap-1 rounded-sm type-small text-muted-foreground no-underline hover:text-foreground"
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4" />
            Your profile
          </Link>
          <h1 className="type-headline pt-5 pb-9">Settings</h1>

          <EmailSettingsSection user={user} />
          <SettingsRow
            title="Password"
            description="Changing it signs you out on your other devices."
            actionLabel="Change password"
            actionText="Change"
            savedMessage="Password changed"
            form={({ saved, cancel }) => (
              <AccountForm
                intent="password"
                submitLabel="Save password"
                pendingLabel="Saving…"
                onSaved={saved}
                onCancel={cancel}
              >
                <CurrentPassword id="account-current-password" autoFocus />
                <Field>
                  <FieldLabel htmlFor="account-new-password">
                    New password
                  </FieldLabel>
                  <PasswordInput
                    id="account-new-password"
                    name="newPassword"
                    autoComplete="new-password"
                    aria-describedby="account-new-password-help"
                    required
                  />
                  <FieldDescription id="account-new-password-help">
                    At least 15 characters, mixing cases, a number and a symbol.
                  </FieldDescription>
                </Field>
              </AccountForm>
            )}
          />
          <section
            aria-labelledby="session-title"
            className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t py-7"
          >
            <div className="flex min-w-0 flex-[1_1_10rem] flex-col gap-1">
              <h2 id="session-title" className="type-title">
                This device
              </h2>
              <p className="type-body text-muted-foreground [overflow-wrap:anywhere]">
                Signed in as @{user.username}.
              </p>
            </div>
            <Form method="post" action="/logout">
              <Button
                type="submit"
                variant="outline"
                size="lg"
                className="h-11 px-4 sm:h-10"
              >
                Sign out
              </Button>
            </Form>
          </section>
          <SettingsRow
            title="Delete account"
            description={
              user.role === "ADMIN"
                ? "The sole administrator account cannot be deleted."
                : "Permanently remove your account, profile photo, projects, scenarios and execution history. Any active experiment will stop immediately."
            }
            actionLabel="Delete account"
            actionText="Delete"
            form={
              user.role === "ADMIN"
                ? undefined
                : ({ cancel }) => (
                    <AccountForm
                      intent="delete-account"
                      submitLabel="Confirm deletion"
                      pendingLabel="Deleting…"
                      errorTitle="Could not delete account"
                      destructive
                      onCancel={cancel}
                    >
                      <CurrentPassword id="account-delete-password" autoFocus />
                    </AccountForm>
                  )
            }
          />
        </main>
      </div>
    </div>
  );
}
