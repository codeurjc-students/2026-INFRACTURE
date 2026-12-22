import type { ReactNode } from "react";
import Logo from "~/components/logo";
import ExitKey, { type Exit } from "./exit-key";
import NightShift from "./night-shift";
import "./error-page.css";

// An error that leaves the page with nothing to show. The ones inside a page that still stands use RouteErrorView.
// The logo is a plain link because the root boundary can render outside the router.
export default function ErrorPage({
  status,
  title,
  description,
  alert = false,
  exit,
  children,
}: Readonly<{
  status: string;
  title: string;
  description: string;
  alert?: boolean;
  exit: Exit;
  children?: ReactNode;
}>) {
  return (
    <>
      <div className="error-page">
        <div className="error-scene">
          <NightShift status={status} />
        </div>
        <header className="mx-auto w-full max-w-7xl px-4 pt-5 sm:px-6">
          <a
            href="/"
            aria-label="Infracture home"
            className="inline-block rounded-md text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Logo className="h-[18px] w-auto" />
          </a>
        </header>
        <main className="error-foot mt-auto pt-24 pb-8 sm:pb-10">
          <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-x-10 gap-y-5 px-4 sm:px-6">
            <div>
              <h1 className="type-headline">{title}</h1>
              <p
                role={alert ? "alert" : undefined}
                className="mt-3 max-w-[54ch] type-body text-muted-foreground"
              >
                {description}
              </p>
            </div>
            <ExitKey {...exit} />
          </div>
        </main>
      </div>
      {children}
    </>
  );
}
