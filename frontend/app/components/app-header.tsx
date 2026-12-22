import { useEffect, useState } from "react";
import { Link, NavLink, useRouteLoaderData } from "react-router";
import Logo from "~/components/logo";
import { buttonVariants } from "~/components/ui/button";
import UserAvatar from "~/components/user-avatar";
import type { clientLoader as privateLoader } from "~/routes/private-layout";
import type { clientLoader as publicLoader } from "~/routes/public-layout";
import "./app-header.css";

const FLOAT_THRESHOLD = 48;

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2 py-1.5 md:px-2.5 type-body no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent motion-safe:transition-colors ${
    isActive
      ? "bg-accent text-foreground"
      : "text-muted-foreground pointer-fine:hover:text-foreground"
  }`;

// Full-width app bar: DOM order follows desktop visual order (logo → nav → account/sign in).
// Static across the application so it never shifts or covers focused content; on the landing
// (`floatOnScroll`), desktop viewports close it into a floating panel after scrolling past the top.
export default function AppHeader({
  floatOnScroll = false,
}: {
  floatOnScroll?: boolean;
} = {}) {
  const [floating, setFloating] = useState(false);

  useEffect(() => {
    if (!floatOnScroll) {
      setFloating(false);
      return;
    }
    const update = () => setFloating(window.scrollY > FLOAT_THRESHOLD);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [floatOnScroll]);

  const privateUser = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )?.user;
  const publicUser = useRouteLoaderData<typeof publicLoader>(
    "routes/public-layout",
  )?.user;
  const user = privateUser ?? publicUser ?? null;

  return (
    <header className={floating ? "app-bar is-floating z-10" : "app-bar z-10"}>
      <div
        className={`mx-auto grid max-w-7xl items-center gap-x-4 px-4 sm:px-6 md:h-14 md:grid-cols-[1fr_auto_1fr] ${
          user ? "grid-cols-[1fr_auto]" : "grid-cols-[1fr_auto_auto]"
        }`}
      >
        <Link
          to="/"
          className="col-start-1 row-start-1 flex h-14 items-center justify-self-start rounded-md text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:h-auto"
          aria-label="Infracture home"
        >
          <Logo className="h-[18px] w-auto" />
        </Link>
        <nav
          aria-label="Main"
          className={`flex min-w-0 items-center ${
            user
              ? "col-span-2 row-start-2 -mx-2 flex-wrap gap-x-0.5 gap-y-1 border-t py-1.5 md:mx-0 md:gap-1 md:col-span-1 md:col-start-2 md:row-start-1 md:flex-nowrap md:justify-self-center md:border-t-0 md:py-0"
              : "col-start-2 row-start-1 md:justify-self-center"
          }`}
        >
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
        </nav>
        {user ? (
          <Link
            to="/account"
            aria-label="Your account"
            className="col-start-2 row-start-1 justify-self-end rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:col-start-3"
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
              className:
                "col-start-3 row-start-1 justify-self-end",
            })}
          >
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}
