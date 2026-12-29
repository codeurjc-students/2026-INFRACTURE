import type { ReactNode } from "react";
import { useRevalidator } from "react-router";
import AppHeader from "~/components/app-header";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import UserAvatar from "~/components/user-avatar";

// Who a profile belongs to, next to what they do. Your own page and the public one share it.
export default function ProfilePage({
  user,
  breadcrumb,
  followStats,
  facts,
  actions,
  children,
}: Readonly<{
  user: {
    username: string;
    displayName: string;
    avatarUrl: string | null;
    bio: string | null;
  };
  breadcrumb?: ReactNode;
  followStats?: ReactNode;
  facts?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <main className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 px-4 pt-8 pb-20 sm:px-6 sm:pt-14 lg:grid-cols-[17rem_minmax(0,1fr)]">
        {breadcrumb && <div className="-mb-6 col-span-full">{breadcrumb}</div>}
        <header className="grid grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-5 lg:grid-cols-[minmax(0,1fr)]">
          <UserAvatar
            user={user}
            className="size-24 text-3xl sm:size-32 sm:text-4xl lg:size-44 lg:text-5xl"
          />
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="font-display text-[clamp(1.75rem,1.4rem+1.4vw,2.25rem)] leading-[1.08] font-[670] tracking-[-0.03em] text-balance [overflow-wrap:anywhere]">
              {user.displayName}
            </h1>
            <p className="type-title text-muted-foreground [overflow-wrap:anywhere]">
              @{user.username}
            </p>
          </div>
          {followStats && <div className="col-span-full">{followStats}</div>}
          {user.bio && (
            <p className="col-span-full max-w-[52ch] type-body text-[15px] leading-[22px] text-pretty [overflow-wrap:anywhere]">
              {user.bio}
            </p>
          )}
          {facts && (
            <div className="col-span-full flex flex-wrap items-center gap-x-5 gap-y-1 type-body text-muted-foreground">
              {facts}
            </div>
          )}
          {actions && (
            <div className="col-span-full flex flex-wrap gap-2 max-sm:*:flex-1 lg:*:flex-1">
              {actions}
            </div>
          )}
        </header>
        <div className="flex min-w-0 flex-col gap-14">{children}</div>
      </main>
    </div>
  );
}

export function ProfileSection({
  id,
  title,
  aside,
  children,
}: Readonly<{
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <section aria-labelledby={id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 pb-4">
        <h2 id={id} className="type-page-title">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Unavailable({ what }: Readonly<{ what: string }>) {
  const revalidator = useRevalidator();
  const retrying = revalidator.state === "loading";

  return (
    <div role="alert" className="flex flex-col items-start gap-4">
      <p className="type-body text-muted-foreground">
        {what} could not be loaded. Try again in a moment.
      </p>
      <Button
        variant="outline"
        disabled={retrying}
        onClick={() => revalidator.revalidate()}
      >
        {retrying && <Spinner data-icon="inline-start" />}
        Try again
      </Button>
    </div>
  );
}
