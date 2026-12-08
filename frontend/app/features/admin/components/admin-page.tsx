import type { ReactNode } from "react";
import AppHeader from "~/components/app-header";
import AdminNav from "./admin-nav";

export default function AdminPage({
  title,
  description,
  action,
  showNav = true,
  children,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  showNav?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main>
          <section className="flex flex-col gap-3 pt-8 pb-6 sm:pt-14 sm:pb-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-3">
                <h1 className="type-headline">{title}</h1>
                <p className="max-w-[58ch] type-title text-muted-foreground">
                  {description}
                </p>
              </div>
              {action}
            </div>
            {showNav && <AdminNav />}
          </section>
          {children}
        </main>
      </div>
    </div>
  );
}
