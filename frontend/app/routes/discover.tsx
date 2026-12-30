import type { Route } from "./+types/discover";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate, useRouteLoaderData } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorView from "~/components/route-error-view";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import { requireUser } from "~/features/auth/session";
import { getPublicProjects } from "~/features/projects/api/project-service";
import BlockTray from "~/features/projects/components/block-tray";
import DiscoverFeed from "~/features/projects/components/discover-feed";
import DiscoverRow from "~/features/projects/components/discover-row";
import PublicProjectBrowser from "~/features/projects/components/public-project-browser";
import {
  discoverPath,
  MAX_BLOCKS,
  parseDiscover,
  type DiscoverParams,
  type DiscoverView,
} from "~/features/projects/discover-params";
import type { clientLoader as publicLayoutLoader } from "./public-layout";

const VIEWS: { id: DiscoverView; label: string }[] = [
  { id: "foryou", label: "For you" },
  { id: "search", label: "Search" },
];

export function meta() {
  return [
    { title: "Discover | Infracture" },
    {
      name: "description",
      content: "Browse published architecture projects in Infracture.",
    },
  ];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const params = parseDiscover(new URL(request.url).searchParams);
  const { q, sort, blocks, following } = params;
  if (following) {
    const me = await requireUser(request);
    const projects = await getPublicProjects({
      page: 0,
      q,
      sort,
      blocks,
      following: true,
    });
    const followingCount =
      projects.page.totalElements === 0
        ? await getPublicProfile(me.username)
            .then((profile) => profile.followingCount)
            .catch(() => null)
        : null;
    return { projects, params, followingCount };
  }
  const projects = await getPublicProjects({ page: 0, q, sort, blocks });
  return { projects, params, followingCount: null };
}

function DiscoverPage({
  children,
  controls,
  fills = false,
}: {
  children: ReactNode;
  controls?: { tabs: ReactNode; tray: ReactNode };
  fills?: boolean;
}) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <main
        className={`mx-auto flex max-w-7xl flex-col gap-4 px-4 pt-4 sm:px-6 sm:pt-6 ${
          fills ? "h-[calc(100svh-4.5rem)] pb-4" : "pb-20"
        }`}
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-5">
          <div className="flex items-center gap-5">
            <h1
              className="type-page-title"
              style={{ fontVariationSettings: '"SHRP" 100, "CRSV" 1' }}
            >
              Discover
            </h1>
            {controls?.tabs}
          </div>
          {controls && <div className="min-w-0 flex-1">{controls.tray}</div>}
        </div>
        {children}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <DiscoverPage>
      <RouteErrorView title="The projects could not be loaded" />
    </DiscoverPage>
  );
}

export default function DiscoverRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projects, params, followingCount } = loaderData;
  const { view, q, sort, blocks, following } = params;
  const layoutData = useRouteLoaderData<typeof publicLayoutLoader>(
    "routes/public-layout",
  );
  const signedIn = layoutData?.user != null || following;
  const navigate = useNavigate();
  // The last thing asked for. The tabs and the tray show it at once, and each change builds on it, so quick
  // changes add up instead of overwriting each other while the results load.
  const latest = useRef(params);
  const [wanted, setWanted] = useState(params);
  useEffect(() => {
    latest.current = params;
    setWanted(params);
  }, [params]);

  function show(change: Partial<DiscoverParams>) {
    latest.current = { ...latest.current, ...change };
    setWanted(latest.current);
    void navigate(discoverPath(latest.current), { replace: true });
  }

  const loadPage = (page: number) =>
    following
      ? getPublicProjects({ page, q, sort, blocks, following: true })
      : getPublicProjects({ page, q, sort, blocks });

  return (
    <DiscoverPage
      fills={view === "foryou"}
      controls={{
        tabs: (
          <ViewTabs
            view={wanted.view}
            onChange={(nextView) => {
              if (nextView !== wanted.view)
                show({
                  view: nextView,
                  q: "",
                  sort: "recent",
                  following: false,
                });
            }}
          />
        ),
        tray: (
          <BlockTray
            blocks={wanted.blocks}
            onChange={(nextBlocks) => show({ blocks: nextBlocks })}
            matches={wanted === params ? projects.page.totalElements : null}
          />
        ),
      }}
    >
      <div
        role="tabpanel"
        id={`panel-${view}`}
        aria-labelledby={`tab-${view}`}
        className={view === "foryou" ? "flex min-h-0 flex-1" : ""}
      >
        {view === "foryou" ? (
          <DiscoverFeed
            key={blocks.join()}
            firstPage={projects}
            loadPage={loadPage}
            blocks={blocks}
            onSimilar={(similar) =>
              show({ blocks: similar.slice(0, MAX_BLOCKS) })
            }
          />
        ) : (
          <PublicProjectBrowser
            basePath="/discover"
            onQuery={(change) => {
              // A search still waiting when the feed is asked for has nothing to do.
              if (latest.current.view === "search") show(change);
            }}
            clearPath="/discover?view=search"
            q={q}
            sort={sort}
            sorts={["recent", "trending", "stars", "name", "load"]}
            blocks={blocks}
            following={following}
            followingPressed={wanted.following}
            canFilterFollowing={signedIn}
            followingCount={followingCount}
            onToggleFollowing={() => {
              if (latest.current.view === "search") {
                show({ following: !latest.current.following });
              }
            }}
            projects={projects}
            loadPage={loadPage}
            renderItem={(project) => (
              <DiscoverRow
                project={project}
                blocks={blocks}
                trending={sort === "trending"}
                showAuthorOnMobile={following}
              />
            )}
            listClassName="divide-y border-y"
            searchId="discover-search"
            searchLabel="Search projects"
            emptyDescription="Published projects with something on their canvas will appear here."
          />
        )}
      </div>
    </DiscoverPage>
  );
}

function ViewTabs({
  view,
  onChange,
}: {
  view: DiscoverView;
  onChange: (view: DiscoverView) => void;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const tab = refs.current[view];
    if (!tab) return;
    const measure = () =>
      setIndicator({ left: tab.offsetLeft, width: tab.offsetWidth });
    measure();
    // Labels change width when the web font arrives.
    const observer = new ResizeObserver(measure);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [view]);

  return (
    <div
      role="tablist"
      aria-label="Ways to discover"
      className="relative flex rounded-lg border bg-card p-0.5"
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const index = VIEWS.findIndex((m) => m.id === view);
        const next =
          VIEWS[
            (index + (event.key === "ArrowRight" ? 1 : -1) + VIEWS.length) %
              VIEWS.length
          ];
        onChange(next.id);
        refs.current[next.id]?.focus();
      }}
    >
      <span
        aria-hidden="true"
        className="tab-indicator absolute top-0.5 bottom-0.5 left-0 rounded-md bg-accent"
        style={{ translate: `${indicator.left}px 0`, width: indicator.width }}
      />
      {VIEWS.map((m) => (
        <button
          key={m.id}
          ref={(el) => {
            refs.current[m.id] = el;
          }}
          role="tab"
          type="button"
          id={`tab-${m.id}`}
          aria-selected={view === m.id}
          aria-controls={view === m.id ? `panel-${m.id}` : undefined}
          tabIndex={view === m.id ? 0 : -1}
          onClick={() => onChange(m.id)}
          className={`relative h-8 rounded-md px-3 type-body font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
            view === m.id
              ? "text-foreground"
              : "text-muted-foreground pointer-fine:hover:text-foreground"
          }`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
