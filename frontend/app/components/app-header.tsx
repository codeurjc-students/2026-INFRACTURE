import { Link, NavLink, useMatch, useRouteLoaderData } from "react-router";
import Logo from "~/components/logo";
import { buttonVariants } from "~/components/ui/button";
import UserAvatar from "~/components/user-avatar";
import type { clientLoader as privateLoader } from "~/routes/private-layout";
import type { clientLoader as publicLoader } from "~/routes/public-layout";

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2.5 py-1.5 type-body no-underline active:bg-accent motion-safe:transition-colors ${
    isActive
      ? "bg-accent text-foreground"
      : "text-muted-foreground pointer-fine:hover:text-foreground"
  }`;

// Full-width app bar: logo on the left, sections in the middle, account or sign in on the right.
export default function AppHeader() {
  const inAdminSection = Boolean(useMatch("/admin/*"));
  const privateUser = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )?.user;
  const publicUser = useRouteLoaderData<typeof publicLoader>(
    "routes/public-layout",
  )?.user;
  const user = privateUser ?? publicUser ?? null;

  return (
    <header className="sticky top-0 z-10 border-b bg-background">
      <div className="mx-auto grid h-14 max-w-7xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 sm:px-6">
        <Link
          to="/"
          className="justify-self-start text-foreground"
          aria-label="Infracture home"
        >
          <Logo className="h-[18px] w-auto" />
        </Link>
        <nav aria-label="Main" className="flex min-w-0 items-center gap-1">
          <NavLink to="/discover" className={navLinkClass}>
            Discover
          </NavLink>
          {user && (
            <>
              <NavLink to="/projects" className={navLinkClass}>
                Projects
              </NavLink>
              <NavLink to="/history" className={navLinkClass}>
                History
              </NavLink>
            </>
          )}
          {user?.role === "ADMIN" && (
            <NavLink
              to="/admin/accounts"
              className={({ isActive }) =>
                navLinkClass({ isActive: isActive || inAdminSection })
              }
            >
              Admin
            </NavLink>
          )}
          <NavLink
            to="/catalogue"
            className={(state) =>
              `hidden sm:inline-flex ${navLinkClass(state)}`
            }
          >
            Component catalogue
          </NavLink>
        </nav>
        {user ? (
          <Link
            to="/account"
            aria-label="Your account"
            className="col-start-3 justify-self-end rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <UserAvatar
              user={user}
              className="size-8 type-caption active:bg-accent pointer-fine:hover:bg-accent motion-safe:transition-colors"
            />
          </Link>
        ) : (
          <Link
            to="/login"
            className={buttonVariants({
              variant: "outline",
              size: "sm",
              className: "col-start-3 justify-self-end",
            })}
          >
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}
