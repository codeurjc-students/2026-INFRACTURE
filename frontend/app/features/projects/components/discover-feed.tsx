import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  CheckIcon,
  Link2Icon,
  ShapesIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useRouteLoaderData } from "react-router";
import type { clientLoader as publicLayoutLoader } from "~/routes/public-layout";
import Notice, { NoticeAction } from "~/components/notice";
import type { PageDTO } from "~/shared/model/PageDTO";
import { usePagedItems } from "~/shared/use-paged-items";
import { getPublicScenarios } from "../api/scenario-service";
import { formatDate } from "../details-form-data";
import { blocksOf } from "../discover-params";
import type {
  PublicProjectDTO,
  ShownScenarioDTO,
} from "../model/PublicProjectDTO";
import { useGraph } from "../use-graph";
import { LoadMeter } from "./architecture-sketch";
import ArchitectureStage from "./architecture-stage";
import { RailStarAction } from "./star-button";
import "./discover.css";

const SHARP = { fontVariationSettings: '"SHRP" 100, "CRSV" 1' };
const LOAD_AHEAD = 3;
const count = new Intl.NumberFormat("en-GB");

function RailButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="group flex flex-col items-center gap-1 outline-none disabled:opacity-40"
    >
      <span className="grid size-11 place-items-center rounded-xl border bg-card group-focus-visible:ring-3 group-focus-visible:ring-ring/50 motion-safe:transition-[background-color,scale] motion-safe:duration-150 group-active:scale-95 pointer-fine:group-hover:bg-accent">
        {children}
      </span>
      <span className="type-caption text-muted-foreground">{label}</span>
    </button>
  );
}

function ShareButton({ projectId }: { projectId: number }) {
  const [copied, setCopied] = useState(false);
  return (
    <RailButton
      label={copied ? "Copied" : "Link"}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(`${location.origin}/discover/${projectId}`)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          });
      }}
    >
      {copied ? (
        <CheckIcon className="size-5" />
      ) : (
        <Link2Icon className="size-5" />
      )}
    </RailButton>
  );
}

// The scenarios of the card in view. A project with several can be flipped through without leaving it.
function useScenarios(
  projectId: number,
  shown: ShownScenarioDTO | null,
  wanted: boolean,
) {
  const [scenarios, setScenarios] = useState<ShownScenarioDTO[] | null>(null);
  const missing = scenarios === null;
  useEffect(() => {
    if (!wanted || !missing) return;
    let live = true;
    const show = (list: ShownScenarioDTO[]) => {
      if (live) setScenarios(list);
    };
    getPublicScenarios(String(projectId)).then(
      (page) => show(page.content),
      () => show([]),
    );
    return () => {
      live = false;
    };
  }, [projectId, wanted, missing]);
  // Only the first page is read, and the one shown may be further back.
  return shown && scenarios && !scenarios.some(({ id }) => id === shown.id)
    ? [shown, ...scenarios]
    : scenarios;
}

function Reel({
  project,
  active,
  near,
  blocks,
  onSimilar,
  viewerUsername,
}: {
  project: PublicProjectDTO;
  active: boolean;
  near: boolean;
  blocks: string[];
  onSimilar: (blocks: string[]) => void;
  viewerUsername: string | null;
}) {
  const scenarios = useScenarios(project.id, project.shownScenario, active);
  const [scenarioId, setScenarioId] = useState(
    project.shownScenario?.id ?? null,
  );
  const [starError, setStarError] = useState<string | null>(null);
  const graph = useGraph(project.id, scenarioId, near);
  const scenario = scenarios?.find((s) => s.id === scenarioId);

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-3 sm:flex-row sm:items-stretch">
      <article
        data-active={active}
        className="reel-card relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-card"
      >
        <div className="relative min-h-28 flex-1 sm:min-h-56 bg-background bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[24px_24px]">
          {graph && graph.components.length > 0 && (
            <ArchitectureStage
              graph={graph}
              active={active}
              label={`Architecture of ${project.name}`}
              highlight={blocks.length ? blocks : undefined}
            />
          )}
          {graph?.components.length === 0 && (
            <p className="absolute inset-0 grid place-items-center type-body text-muted-foreground">
              Nothing on the canvas yet
            </p>
          )}
          {graph === null && (
            <p className="absolute inset-0 grid place-items-center type-body text-muted-foreground">
              This design could not be loaded
            </p>
          )}
          <div className="absolute top-3 left-3 z-10 flex max-w-[calc(100%-9.5rem)] rounded-lg bg-card/90 px-2 py-1 backdrop-blur-sm sm:top-4 sm:left-4 flex-wrap items-center gap-1.5">
            {scenarios && scenarios.length > 1
              ? scenarios.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={s.id === scenarioId}
                    onClick={() => setScenarioId(s.id)}
                    className={`h-7 rounded-md px-2.5 type-small font-semibold ${
                      s.id === scenarioId
                        ? "bg-foreground text-background"
                        : "bg-background/80 text-muted-foreground pointer-fine:hover:text-foreground"
                    }`}
                  >
                    {s.name}
                  </button>
                ))
              : scenario && (
                  <span className="truncate type-small text-muted-foreground">
                    Scenario ·{" "}
                    <span className="text-foreground">{scenario.name}</span>
                  </span>
                )}
          </div>
          <div className="pointer-events-none absolute top-3 right-3 z-10 rounded-lg bg-card/90 px-2 py-1 backdrop-blur-sm sm:top-4 sm:right-4">
            <LoadMeter graph={graph} className="text-muted-foreground" />
          </div>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-t px-5 py-3 sm:px-7 sm:py-5">
          <div className="flex min-w-0 flex-col gap-1">
            <h2
              className="font-display text-[1.75rem] leading-[1.1] font-[640] tracking-[-0.03em] sm:text-[2.25rem]"
              style={SHARP}
            >
              <Link
                to={`/discover/${project.id}`}
                className="text-foreground no-underline"
              >
                {project.name}
              </Link>
            </h2>
            {project.description && (
              <p className="line-clamp-1 max-w-[60ch] sm:line-clamp-2 type-body text-muted-foreground">
                {project.description}
              </p>
            )}
            {starError && (
              <Notice title="Could not update star" detail={starError} />
            )}
          </div>
          <div className="relative flex items-center gap-2 type-small text-muted-foreground">
            <span
              aria-hidden
              className="grid size-7 place-items-center rounded-full bg-accent type-caption font-semibold text-foreground"
            >
              {project.author.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span className="flex flex-col">
              <Link
                to={`/users/${project.author.username}`}
                className="text-foreground no-underline underline-offset-4 outline-none after:absolute after:-inset-1 after:rounded-md hover:underline focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
              >
                {project.author.displayName}
              </Link>
              {project.publishedAt && formatDate(project.publishedAt)}
            </span>
          </div>
        </div>
      </article>
      <div className="flex shrink-0 justify-around gap-3 sm:flex-col sm:justify-end">
        <RailStarAction
          key={project.id}
          projectId={project.id}
          projectName={project.name}
          initialCount={project.starCount}
          signedIn={viewerUsername !== null}
          canStar={
            viewerUsername !== null &&
            viewerUsername !== project.author.username
          }
          active={active}
          onError={setStarError}
        />
        <RailButton
          label="Similar"
          disabled={!graph?.components.length}
          onClick={() => graph && onSimilar(blocksOf(graph))}
        >
          <ShapesIcon className="size-5" />
        </RailButton>
        <ShareButton projectId={project.id} />
        <Link
          to={`/discover/${project.id}`}
          className="group flex flex-col items-center gap-1 no-underline outline-none"
        >
          <span className="grid size-11 place-items-center rounded-xl bg-foreground text-background group-focus-visible:ring-3 group-focus-visible:ring-ring/50 motion-safe:transition-[scale] motion-safe:duration-150 group-active:scale-95">
            <ArrowUpRightIcon className="size-5" />
          </span>
          <span className="type-caption text-muted-foreground">Open</span>
        </Link>
      </div>
    </div>
  );
}

// One design at a time, newest first. Start it again with a key when the blocks change.
export default function DiscoverFeed({
  firstPage,
  loadPage,
  blocks,
  onSimilar,
}: {
  firstPage: PageDTO<PublicProjectDTO>;
  loadPage: (page: number) => Promise<PageDTO<PublicProjectDTO>>;
  blocks: string[];
  onSimilar: (blocks: string[]) => void;
}) {
  const layoutData = useRouteLoaderData<typeof publicLayoutLoader>(
    "routes/public-layout",
  );
  const viewerUsername = layoutData?.user?.username ?? null;
  const { items, total, hasMore, loading, error, loadMore } = usePagedItems(
    firstPage,
    loadPage,
  );
  const [active, setActive] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          if (record.isIntersecting) {
            setActive(Number((record.target as HTMLElement).dataset.index));
          }
        }
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll("[data-index]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items.length]);

  const nearEnd = active >= items.length - LOAD_AHEAD;
  useEffect(() => {
    if (nearEnd && hasMore && !loading && !error) void loadMore();
    // loadMore is new on every render; what matters is reaching the end.
  }, [nearEnd, hasMore, loading, error]);

  function go(step: number) {
    const root = scroller.current;
    const slide = root?.querySelector<HTMLElement>(
      `[data-index="${active + step}"]`,
    );
    if (root && slide)
      root.scrollTo({ top: slide.offsetTop, behavior: "smooth" });
  }

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <div
        ref={scroller}
        role="region"
        tabIndex={0}
        aria-label="Designs, one at a time"
        onKeyDown={(event) => {
          if (event.key === "j") go(1);
          if (event.key === "k") go(-1);
        }}
        className="relative min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-2xl outline-none [scrollbar-width:none] focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {items.length === 0 && (
          <div className="grid h-full place-items-center rounded-2xl border bg-card p-8 text-center">
            <p className="max-w-sm type-title text-muted-foreground">
              {blocks.length > 0
                ? "No design uses all of these blocks yet. Remove one from the tray."
                : "No designs yet. Published projects with something on their canvas appear here."}
            </p>
          </div>
        )}
        {items.map((project, index) => (
          <section
            key={project.id}
            data-index={index}
            aria-label={project.name}
            className="flex h-full snap-start snap-always flex-col gap-2 pb-2"
          >
            <Reel
              project={project}
              active={index === active}
              near={Math.abs(index - active) <= 1}
              blocks={blocks}
              onSimilar={onSimilar}
              viewerUsername={viewerUsername}
            />
            {items[index + 1] && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => go(1)}
                className="flex items-center gap-2 self-center rounded-lg px-2 py-0.5 type-small text-muted-foreground pointer-fine:hover:text-foreground"
              >
                <ArrowDownIcon aria-hidden="true" className="size-3.5" />
                Next · {items[index + 1].name}
              </button>
            )}
          </section>
        ))}
        {error && (
          <div className="flex h-full snap-start items-center justify-center rounded-2xl border bg-card p-8">
            <Notice
              title="Could not load more designs"
              actions={
                <NoticeAction onClick={() => void loadMore()}>
                  Try again
                </NoticeAction>
              }
            />
          </div>
        )}
      </div>
      <div className="hidden flex-col items-center justify-center gap-2 lg:flex">
        <button
          type="button"
          aria-label="Previous design"
          disabled={active === 0}
          onClick={() => go(-1)}
          className="grid size-10 place-items-center rounded-xl border bg-card disabled:opacity-40 pointer-fine:hover:bg-accent"
        >
          <ArrowUpIcon className="size-4" />
        </button>
        <span className="type-caption text-muted-foreground tabular-nums">
          {total > 0 && `${active + 1}/${count.format(total)}`}
        </span>
        <button
          type="button"
          aria-label="Next design"
          disabled={active >= items.length - 1}
          onClick={() => go(1)}
          className="grid size-10 place-items-center rounded-xl border bg-card disabled:opacity-40 pointer-fine:hover:bg-accent"
        >
          <ArrowDownIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}
