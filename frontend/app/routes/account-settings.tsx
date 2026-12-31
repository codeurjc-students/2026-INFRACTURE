import type { Route } from "./+types/account-settings";
import {
  ChevronLeftIcon,
  CircleCheckIcon,
  ClockIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  useFetcher,
  useLocation,
  useNavigate,
  useRevalidator,
  useRouteLoaderData,
} from "react-router";
import AppHeader from "~/components/app-header";
import Notice, { noticeAction } from "~/components/notice";
import { Button, buttonVariants } from "~/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Spinner } from "~/components/ui/spinner";
import { accountAction } from "~/features/auth/account-action";
import {
  cancelEmailChange,
  getEmailChangeStatus,
  getEmailVerificationStatus,
} from "~/features/auth/api/auth-service";
import AccountForm from "~/features/auth/components/account-form";
import ChangeEmailDialog from "~/features/auth/components/change-email-dialog";
import PasswordInput from "~/features/auth/components/password-input";
import SettingsRow from "~/features/auth/components/settings-row";
import VerificationCodePanel from "~/features/auth/components/verification-code-panel";
import type { EmailChangeStatusDTO } from "~/features/auth/model/EmailChangeStatusDTO";
import type { EmailVerificationStatusDTO } from "~/features/auth/model/EmailVerificationStatusDTO";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import { HttpError } from "~/shared/api/api-fetch";
import type { clientLoader as privateLoader } from "./private-layout";

export function meta() {
  return [{ title: "Settings | Infracture" }];
}

export async function clientLoader() {
  try {
    const emailChange = await getEmailChangeStatus();
    return { emailChange, emailChangeError: false };
  } catch {
    return { emailChange: null, emailChangeError: true };
  }
}

export const clientAction = accountAction;

type SettingsNavigationState = {
  emailChanged?: boolean;
  emailChangeCancelled?: boolean;
} | null;

type EmailSectionMode =
  | "closed"
  | "verify"
  | "changed"
  | "change-cancelled"
  | "verified"
  | "cancelled";

function initialEmailMode(navState: SettingsNavigationState): EmailSectionMode {
  if (navState?.emailChanged) {
    return "changed";
  }
  if (navState?.emailChangeCancelled) {
    return "change-cancelled";
  }
  return "closed";
}

function emailStatusLabel(mode: EmailSectionMode): string {
  if (mode === "verified") {
    return "Email verified";
  }
  if (mode === "change-cancelled") {
    return "Email change cancelled";
  }
  return "Email changed";
}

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

function EmailSettingsSection({
  user,
  emailChange,
  emailChangeError,
}: Readonly<{
  user: UserDTO;
  emailChange: EmailChangeStatusDTO | null;
  emailChangeError: boolean;
}>) {
  const titleId = useId();
  const revalidator = useRevalidator();
  const location = useLocation();
  const navigate = useNavigate();

  const navState = location.state as SettingsNavigationState;
  const [mode, setMode] = useState<EmailSectionMode>(() =>
    initialEmailMode(navState),
  );
  const [verificationStatus, setVerificationStatus] =
    useState<EmailVerificationStatusDTO | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [cancellingChange, setCancellingChange] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const verifyTriggerRef = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  // Clear one-shot navigation state from history so reloading Settings never replays the banner or steals focus.
  useEffect(() => {
    if (navState?.emailChanged || navState?.emailChangeCancelled) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [navState, location.pathname, navigate]);

  useLayoutEffect(() => {
    if (mode === "cancelled") {
      verifyTriggerRef.current?.focus();
    } else if (
      mode === "changed" ||
      mode === "change-cancelled" ||
      mode === "verified"
    ) {
      statusRef.current?.focus();
    }
  }, [mode]);

  async function openVerification() {
    setActionError(null);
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
      setActionError(
        "Could not load verification status. Try again in a moment.",
      );
    } finally {
      setLoadingStatus(false);
    }
  }

  async function handleCancelPendingChange() {
    if (cancellingChange) {
      return;
    }
    setActionError(null);
    setCancellingChange(true);
    try {
      await cancelEmailChange();
      setMode("change-cancelled");
      revalidator.revalidate();
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        navigate(
          `/login?${new URLSearchParams({ redirectTo: location.pathname })}`,
          { replace: true },
        );
        return;
      }
      setActionError(
        "Could not cancel the pending email change. Try again in a moment.",
      );
    } finally {
      setCancellingChange(false);
    }
  }

  const pendingEmail =
    mode === "change-cancelled" ? null : (emailChange?.pendingEmail ?? null);
  const showStatus =
    !pendingEmail &&
    (mode === "changed" ||
      mode === "change-cancelled" ||
      mode === "verified");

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
            {pendingEmail && (
              <span className="inline-flex items-center gap-1.5 type-small font-medium text-recovering-text">
                <ClockIcon aria-hidden="true" className="size-3.5" />
                Pending confirmation
              </span>
            )}
          </div>
          <p className="max-w-[56ch] type-body text-muted-foreground [overflow-wrap:anywhere]">
            {user.email}
          </p>
          {!user.emailVerified && (
            <p className="max-w-[56ch] type-caption text-muted-foreground">
              Until you verify it, you can&apos;t reset a forgotten password.
            </p>
          )}
          {showStatus && (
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
              {emailStatusLabel(mode)}
            </p>
          )}
        </div>
        {mode !== "verify" && (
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
            <ChangeEmailDialog
              user={user}
              onOpened={() => setActionError(null)}
            />
          </div>
        )}
      </div>

      {emailChangeError && (
        <div className="pt-4">
          <Notice
            title="Could not load pending email change status."
            actions={
              <button
                type="button"
                className={noticeAction}
                onClick={() => revalidator.revalidate()}
              >
                Try again
              </button>
            }
          />
        </div>
      )}

      {actionError && (
        <div className="pt-4">
          <Notice title={actionError} />
        </div>
      )}

      {pendingEmail && mode !== "verify" && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border bg-card px-4 py-3.5">
          <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
            <p className="type-small font-medium text-foreground [overflow-wrap:anywhere]">
              Pending change to {pendingEmail}
            </p>
            <p className="type-caption text-muted-foreground">
              Your current email stays active until you confirm the new one.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/account/confirm-email-change"
              className={buttonVariants({
                size: "lg",
                className: "h-10 px-4 no-underline",
              })}
            >
              Enter code
            </Link>
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={cancellingChange}
              onClick={handleCancelPendingChange}
              className="h-10 px-4"
            >
              {cancellingChange ? (
                <>
                  <Spinner className="size-4" />
                  Cancelling…
                </>
              ) : (
                "Cancel change"
              )}
            </Button>
          </div>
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
    </section>
  );
}

function FollowListsPrivacySection({ user }: Readonly<{ user: UserDTO }>) {
  const titleId = useId();
  const descId = useId();
  const fetcher = useFetcher<typeof accountAction>();
  const pending = fetcher.state !== "idle";
  const pendingValue = fetcher.formData?.get("followListsPublic");
  const checked =
    pendingValue !== undefined && pendingValue !== null
      ? pendingValue === "true"
      : user.followListsPublic;
  const result = fetcher.data;
  const saved = !pending && result && "saved" in result;
  const error = !pending && result && "error" in result ? result.error : null;

  function toggle() {
    if (pending) {
      return;
    }
    void fetcher.submit(
      {
        intent: "follow-lists-privacy",
        followListsPublic: String(!checked),
      },
      { method: "post" },
    );
  }

  return (
    <section aria-labelledby={titleId} className="border-t py-7">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-[1_1_12rem] flex-col gap-1">
          <h2 id={titleId} className="type-title">
            Followers and following
          </h2>
          <p
            id={descId}
            className="max-w-[56ch] type-body text-muted-foreground"
          >
            Let others see who follows you and who you follow.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            role="status"
            className="min-w-12 text-right type-small text-muted-foreground"
          >
            {saved ? (
              <span className="enter-soft inline-flex items-center gap-1 text-foreground">
                <CircleCheckIcon
                  aria-hidden="true"
                  className="size-3.5 text-healthy-text"
                />
                Saved
              </span>
            ) : null}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-labelledby={titleId}
            aria-describedby={descId}
            aria-disabled={pending}
            aria-busy={pending}
            onClick={toggle}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-md border p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-colors ${
              pending ? "cursor-wait opacity-70" : "cursor-pointer"
            } ${
              checked
                ? "border-foreground/30 bg-primary"
                : "border-input bg-card"
            }`}
          >
            <span
              aria-hidden="true"
              className={`block size-5 rounded-[4px] motion-safe:transition-transform motion-safe:duration-150 ${
                checked
                  ? "translate-x-5 bg-primary-foreground"
                  : "translate-x-0 bg-muted-foreground"
              }`}
            />
          </button>
        </div>
      </div>
      {error && (
        <div className="pt-3">
          <Notice title="Could not update privacy setting" detail={error} />
        </div>
      )}
    </section>
  );
}

export default function AccountSettingsRoute({
  loaderData,
}: Partial<Pick<Route.ComponentProps, "loaderData">> = {}) {
  const { user } = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )!;
  const emailChange = loaderData?.emailChange ?? null;
  const emailChangeError = loaderData?.emailChangeError ?? false;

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

          <EmailSettingsSection
            user={user}
            emailChange={emailChange}
            emailChangeError={emailChangeError}
          />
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
          <FollowListsPrivacySection user={user} />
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
