import { ChevronLeftIcon } from "lucide-react";
import { Form, Link, useRouteLoaderData } from "react-router";
import AppHeader from "~/components/app-header";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { accountAction } from "~/features/auth/account-action";
import AccountForm from "~/features/auth/components/account-form";
import PasswordInput from "~/features/auth/components/password-input";
import SettingsRow from "~/features/auth/components/settings-row";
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

          <SettingsRow
            title="Email"
            description={user.email}
            actionLabel="Change email"
            actionText="Change"
            savedMessage="Email changed"
            form={({ saved, cancel }) => (
              <AccountForm
                intent="email"
                submitLabel="Save email"
                pendingLabel="Saving…"
                onSaved={saved}
                onCancel={cancel}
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
            )}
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
