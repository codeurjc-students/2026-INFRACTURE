import type { Route } from "./+types/home";
import { Form, Link } from "react-router";
import Logo from "~/components/logo";
import { Button, buttonVariants } from "~/components/ui/button";
import { getCurrentUser } from "~/features/auth/api/auth-service";

export function meta() {
  return [
    { title: "Infracture" },
    {
      name: "description",
      content:
        "Design distributed system scenarios, run controlled local experiments and share public architectures.",
    },
  ];
}

export async function clientLoader() {
  const user = await getCurrentUser().catch(() => null);
  return { user };
}

export default function Home({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { user } = loaderData;

  return (
    <main className="mx-auto flex min-h-svh max-w-5xl flex-col items-start justify-center gap-8 px-6 py-12">
      <div className="flex flex-col items-start gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Logo className="h-8 w-auto" />
          <span className="rounded-full border bg-card px-2.5 py-0.5 type-caption text-muted-foreground">
            0.1.0 in development
          </span>
        </div>
        <h1 className="max-w-[24ch] type-headline">
          Design distributed systems and test how they behave under load.
        </h1>
        <p className="max-w-[58ch] type-title text-muted-foreground">
          Infracture is a local workbench for building architecture scenarios
          from controlled components, running real container experiments and
          sharing public projects read-only.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        {user && (
          <>
            <Link to="/projects" className={buttonVariants({ size: "lg" })}>
              Open your projects
            </Link>
            <Link
              to="/history"
              className={buttonVariants({
                size: "lg",
                variant: "outline",
              })}
            >
              Execution history
            </Link>
          </>
        )}
        {user?.role === "ADMIN" && (
          <Link
            to="/admin/accounts"
            className={buttonVariants({
              size: "lg",
              variant: "outline",
            })}
          >
            Administration
          </Link>
        )}
        <Link
          to="/discover"
          className={buttonVariants({
            size: "lg",
            variant: user ? "outline" : "default",
          })}
        >
          Discover projects
        </Link>
        <Link
          to="/catalogue"
          className={buttonVariants({
            size: "lg",
            variant: "outline",
          })}
        >
          Open component catalogue
        </Link>
      </div>

      <section
        aria-label="What is available in this version"
        className="grid w-full gap-3 sm:grid-cols-3"
      >
        <div className="rounded-xl border bg-card p-4">
          <h2 className="type-body font-medium text-foreground">
            Private projects and scenarios
          </h2>
          <p className="mt-1 type-small text-muted-foreground">
            Organize experiments in private projects, compose graphs and run
            controlled local executions.
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <h2 className="type-body font-medium text-foreground">
            Voluntary publication
          </h2>
          <p className="mt-1 type-small text-muted-foreground">
            Publish a project when you want to share it and make it private
            again at any time.
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <h2 className="type-body font-medium text-foreground">
            Controlled component catalogue
          </h2>
          <p className="mt-1 type-small text-muted-foreground">
            Inspect the supported infrastructure templates and their allowed
            configuration options.
          </p>
        </div>
      </section>

      {user ? (
        <Form
          method="post"
          action="/logout"
          className="flex flex-wrap items-center gap-3"
        >
          <p className="type-body text-muted-foreground">
            Signed in as{" "}
            <Link
              to="/account"
              className="text-foreground underline underline-offset-4"
            >
              {user.displayName}
            </Link>
          </p>
          <Button type="submit" variant="outline">
            Sign out
          </Button>
        </Form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/login" className={buttonVariants({ variant: "outline" })}>
            Sign in
          </Link>
          <Link
            to="/register"
            className={buttonVariants({ variant: "ghost" })}
          >
            Create account
          </Link>
        </div>
      )}
    </main>
  );
}
