import { StarIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import Notice, { NoticeAction } from "~/components/notice";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { HttpError } from "~/shared/api/api-fetch";
import { getPublicProjectStarHistory } from "../api/project-service";
import type {
  StarHistoryDTO,
  StarHistoryGrouping,
  StarHistoryPointDTO,
} from "../model/StarHistoryDTO";
import {
  formatPeriodLabel,
  GROUPING_BADGE,
  GROUPING_COLUMN,
  GROUPING_NOUN,
  longUtcDateFormat,
  parseUtcDay,
  starNumberFormat,
  starWord,
} from "../star-history-format";
import type { ProjectStarState } from "./star-button";
import "./star-history.css";

const StarHistoryChart = lazy(() => import("./star-history-chart"));

const DISCLAIMER =
  "Counts current stars only. Removing a star also removes it from the past.";

function StarHistoryTable({
  points,
  grouping,
  asOf,
}: Readonly<{
  points: StarHistoryPointDTO[];
  grouping: StarHistoryGrouping;
  asOf: string;
}>) {
  const rows = points
    .filter((point, index) => index > 0 && point.added > 0)
    .reverse();

  return (
    <table className="sr-only">
      <caption>
        New and total stars by {GROUPING_NOUN[grouping]}, in UTC, latest first
      </caption>
      <thead>
        <tr>
          <th scope="col">{GROUPING_COLUMN[grouping]}</th>
          <th scope="col">New</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((point) => (
          <tr key={point.from}>
            <th scope="row">
              {formatPeriodLabel(point, grouping, asOf).replace(
                /^Week of /,
                "",
              )}
            </th>
            <td>{starNumberFormat.format(point.added)}</td>
            <td>{starNumberFormat.format(point.total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EmptyStarHistory({
  projectId,
  owner,
  signedIn,
  starState,
}: Readonly<{
  projectId: number;
  owner: boolean;
  signedIn: boolean;
  starState?: ProjectStarState;
}>) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const description = owner
    ? "Share the public link so people can find it and star it."
    : "Be the first, and its history starts today.";

  const publicPath = `/discover/${projectId}`;
  const loginPath = `/login?${new URLSearchParams({ redirectTo: publicPath })}`;

  function copyPublicLink() {
    const url = new URL(publicPath, location.href).href;
    if (!navigator.clipboard?.writeText) {
      setCopyStatus("Could not copy the link");
      return;
    }
    void navigator.clipboard.writeText(url).then(
      () => setCopyStatus("Link copied"),
      () => setCopyStatus("Could not copy the link"),
    );
  }

  const starBusy =
    !starState || !starState.loaded || starState.pending || starState.starred;

  return (
    <div className="star-empty">
      <div className="flex flex-col items-start gap-1">
        <p className="type-body font-[560]">No stars yet</p>
        <p className="type-body text-muted-foreground">{description}</p>
        <span className="mt-2 flex flex-wrap items-center gap-3">
          {owner ? (
            <>
              <Button variant="outline" size="sm" onClick={copyPublicLink}>
                Copy public link
              </Button>
              <span role="status" className="type-small text-muted-foreground">
                {copyStatus}
              </span>
            </>
          ) : !signedIn ? (
            <Link
              to={loginPath}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Sign in to star
            </Link>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                aria-disabled={starBusy}
                aria-busy={starState?.pending}
                className={starBusy ? "cursor-wait opacity-75" : ""}
                onClick={() => {
                  if (!starBusy) {
                    void starState.star();
                  }
                }}
              >
                <StarIcon data-icon="inline-start" className="size-3.5" />
                Star
              </Button>
              {starState?.error && starState.errorSource === "empty" && (
                <Notice
                  title="Could not update star"
                  detail={starState.error}
                />
              )}
            </>
          )}
        </span>
      </div>
      <div className="star-empty-axis" aria-hidden="true">
        <span>Today</span>
      </div>
    </div>
  );
}

export type ProjectTab = "scenarios" | "stars";

const PROJECT_TABS: readonly { id: ProjectTab; label: string }[] = [
  { id: "scenarios", label: "Scenarios" },
  { id: "stars", label: "Star history" },
];

export function ProjectViewTabs({
  tab,
  onChange,
}: Readonly<{
  tab: ProjectTab;
  onChange: (next: ProjectTab) => void;
}>) {
  const refs = useRef<Record<ProjectTab, HTMLButtonElement | null>>({
    scenarios: null,
    stars: null,
  });
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const active = refs.current[tab];
    if (!active) return;
    const measure = () =>
      setIndicator({ left: active.offsetLeft, width: active.offsetWidth });
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(active);
    return () => observer.disconnect();
  }, [tab]);

  return (
    <div
      role="tablist"
      aria-label="Project sections"
      className="relative inline-flex self-start rounded-lg border bg-card p-0.5"
      onKeyDown={(event) => {
        const index = PROJECT_TABS.findIndex((item) => item.id === tab);
        let nextIndex: number;
        if (event.key === "ArrowRight") {
          nextIndex = (index + 1) % PROJECT_TABS.length;
        } else if (event.key === "ArrowLeft") {
          nextIndex = (index - 1 + PROJECT_TABS.length) % PROJECT_TABS.length;
        } else if (event.key === "Home") {
          nextIndex = 0;
        } else if (event.key === "End") {
          nextIndex = PROJECT_TABS.length - 1;
        } else {
          return;
        }
        event.preventDefault();
        const next = PROJECT_TABS[nextIndex];
        onChange(next.id);
        refs.current[next.id]?.focus();
      }}
    >
      <span
        aria-hidden="true"
        className="project-tab-indicator absolute top-0.5 bottom-0.5 left-0 rounded-md bg-accent"
        style={{ translate: `${indicator.left}px 0`, width: indicator.width }}
      />
      {PROJECT_TABS.map((item) => (
        <button
          key={item.id}
          ref={(element) => {
            refs.current[item.id] = element;
          }}
          role="tab"
          type="button"
          id={`project-tab-${item.id}`}
          aria-selected={tab === item.id}
          aria-controls={
            tab === item.id ? `project-panel-${item.id}` : undefined
          }
          tabIndex={tab === item.id ? 0 : -1}
          onClick={() => onChange(item.id)}
          className={`relative h-8 cursor-pointer rounded-md px-3 type-body font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
            tab === item.id
              ? "text-foreground"
              : "text-muted-foreground pointer-fine:hover:text-foreground"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

type HistoryStatus =
  | { kind: "loading" }
  | { kind: "ready"; data: StarHistoryDTO }
  | { kind: "error"; notFound: boolean };

function LoadingChartPlaceholder() {
  return (
    <p
      role="status"
      className="grid h-[252px] place-items-center type-body text-muted-foreground"
    >
      <span className="flex items-center gap-2.5">
        <Spinner aria-hidden="true" className="size-4" />
        Loading star history…
      </span>
    </p>
  );
}

export default function StarHistorySection({
  projectId,
  owner = false,
  signedIn = false,
  starState,
}: Readonly<{
  projectId: number;
  owner?: boolean;
  signedIn?: boolean;
  starState?: ProjectStarState;
}>) {
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusInsideRef = useRef(false);
  const [state, setState] = useState<HistoryStatus>({ kind: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const syncVersion = starState?.syncVersion ?? 0;

  useEffect(() => {
    let cancelled = false;
    getPublicProjectStarHistory(String(projectId)).then(
      (data) => {
        if (cancelled) return;
        focusInsideRef.current = Boolean(
          sectionRef.current?.contains(document.activeElement),
        );
        setState({ kind: "ready", data });
      },
      (error) => {
        if (cancelled) return;
        focusInsideRef.current = Boolean(
          sectionRef.current?.contains(document.activeElement),
        );
        setState({
          kind: "error",
          notFound: error instanceof HttpError && error.status === 404,
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, syncVersion, reloadCount]);

  // If the focused control inside this section unmounted on transition, continue keyboard flow from the heading.
  useLayoutEffect(() => {
    if (!focusInsideRef.current) return;
    focusInsideRef.current = false;
    if (
      document.activeElement === document.body ||
      document.activeElement === null
    ) {
      headingRef.current?.focus();
    }
  }, [state]);

  const points = state.kind === "ready" ? state.data.points : [];
  const hasStars = state.kind === "ready" && points.length > 0;
  const totalStars = hasStars ? points[points.length - 1].total : 0;
  const asOf = hasStars ? points[points.length - 1].to : null;
  const recentStars = state.kind === "ready" ? state.data.recentStars : 0;
  const recentLabel =
    recentStars > 0
      ? `${starNumberFormat.format(recentStars)} new in the last 30 days`
      : "None in the last 30 days";
  const srSummary =
    hasStars && state.data.firstStarDate
      ? `${starNumberFormat.format(totalStars)} ${starWord(totalStars)} since ${longUtcDateFormat.format(new Date(parseUtcDay(state.data.firstStarDate)))}, ${starNumberFormat.format(recentStars)} in the last 30 days.`
      : "";

  return (
    <section
      ref={sectionRef}
      aria-labelledby="star-history-heading"
      className="relative pt-2"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 pb-3">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
          <h2
            ref={headingRef}
            id="star-history-heading"
            tabIndex={-1}
            className="type-title font-[620] outline-none"
          >
            Star history
          </h2>
          {hasStars && (
            <span className="flex flex-wrap items-baseline gap-x-2 type-small text-muted-foreground tabular-nums">
              <strong className="font-semibold text-foreground">
                {starNumberFormat.format(totalStars)} {starWord(totalStars)}
              </strong>
              <span aria-hidden="true">·</span>
              <span>{recentLabel}</span>
            </span>
          )}
        </div>
        {hasStars && (
          <span className="font-mono type-caption text-muted-foreground">
            {GROUPING_BADGE[state.data.grouping]}
          </span>
        )}
      </div>

      {state.kind === "loading" && <LoadingChartPlaceholder />}

      {state.kind === "error" && (
        <Notice
          className="pt-2"
          title={
            state.notFound
              ? "This project is no longer public."
              : "The chart could not be loaded"
          }
          actions={
            state.notFound ? undefined : (
              <NoticeAction
                onClick={() => {
                  focusInsideRef.current = true;
                  setState({ kind: "loading" });
                  setReloadCount((count) => count + 1);
                }}
              >
                Try again
              </NoticeAction>
            )
          }
        />
      )}

      {state.kind === "ready" && !hasStars && (
        <EmptyStarHistory
          projectId={projectId}
          owner={owner}
          signedIn={signedIn}
          starState={starState}
        />
      )}

      {hasStars && asOf && (
        <div className="rounded-xl border bg-card/60 px-4 pt-4 pb-3 sm:px-5">
          <Suspense fallback={<LoadingChartPlaceholder />}>
            <StarHistoryChart
              points={points}
              grouping={state.data.grouping}
              asOf={asOf}
            />
          </Suspense>
          <p className="pt-2 type-small text-pretty text-muted-foreground">
            {DISCLAIMER}
          </p>
          <StarHistoryTable
            points={points}
            grouping={state.data.grouping}
            asOf={asOf}
          />
          <p className="sr-only">{srSummary}</p>
        </div>
      )}
    </section>
  );
}
