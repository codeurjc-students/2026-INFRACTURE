import type { ReactNode } from "react";
import UserAvatar from "~/components/user-avatar";

// Who a profile belongs to. Your own page and the public one open with the same header.
export default function ProfileHeader({
  user,
  facts,
  actions,
}: Readonly<{
  user: { username: string; displayName: string; avatarUrl: string | null };
  facts: ReactNode;
  actions?: ReactNode;
}>) {
  return (
    <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-5 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-x-10 lg:gap-y-4">
      <UserAvatar
        user={user}
        className="size-24 text-3xl sm:size-32 sm:text-4xl lg:row-span-2 lg:size-40 lg:text-5xl"
      />
      <div className="flex min-w-0 flex-col gap-1.5 lg:self-end">
        <h1 className="type-headline [overflow-wrap:anywhere]">
          {user.displayName}
        </h1>
        <p className="type-title text-muted-foreground [overflow-wrap:anywhere]">
          @{user.username}
        </p>
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-x-6 gap-y-1 type-body text-muted-foreground lg:col-span-1 lg:col-start-2 lg:self-start">
        {facts}
      </div>
      {actions && (
        <div className="col-span-2 flex flex-wrap gap-2 max-sm:*:flex-1 lg:col-span-1 lg:col-start-3 lg:row-span-2 lg:row-start-1">
          {actions}
        </div>
      )}
    </header>
  );
}
