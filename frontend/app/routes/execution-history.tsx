import type { Route } from "./+types/execution-history";
import { ArrowUpDownIcon, XIcon } from "lucide-react";
import { Link, useNavigate, useRevalidator, useRouteError } from "react-router";
import AppHeader from "~/components/app-header";
import PagedList from "~/components/paged-list";
import RouteErrorView, {
  isUnauthorizedError,
  SessionExpiredView,
} from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  getExecutionHistory,
  type ExecutionHistoryFilters,
} from "~/features/execution-history/api/execution-history-service";
import ExecutionHistoryRow from "~/features/execution-history/components/execution-history-row";
import { localDateRangeToIso } from "~/features/execution-history/history-format";
import type {
  ExecutionHistorySort,
  ExecutionResultFilter,
} from "~/features/execution-history/model/ExecutionSummaryDTO";

type ResultOption = "ALL" | ExecutionResultFilter;

const RESULT_LABELS: Record<ResultOption, string> = {
  ALL: "All results",
  COMPLETED: "Completed / Stopped",
  FAILED: "Failed",
  INTERRUPTED: "Interrupted",
  ACTIVE: "In progress",
};

const SORT_LABELS: Record<ExecutionHistorySort, string> = {
  recent: "Newest first",
  oldest: "Oldest first",
  longest: "Longest duration",
  shortest: "Shortest duration",
};

const RESULTS = new Set<ExecutionResultFilter>([
  "COMPLETED",
  "FAILED",
  "INTERRUPTED",
  "ACTIVE",
]);
const SORTS = new Set<ExecutionHistorySort>([
  "recent",
  "oldest",
  "longest",
  "shortest",
]);

function historyPath(next: {
  scenarioId?: number;
  result?: ExecutionResultFilter;
  fromDate: string;
  toDate: string;
  sort: ExecutionHistorySort;
}) {
  const params = new URLSearchParams();
  if (next.scenarioId !== undefined) {
    params.set("scenarioId", String(next.scenarioId));
  }
  if (next.result) {
    params.set("result", next.result);
  }
  if (next.fromDate) {
    params.set("fromDate", next.fromDate);
  }
  if (next.toDate) {
    params.set("toDate", next.toDate);
  }
  if (next.sort !== "recent") {
    params.set("sort", next.sort);
  }
  const search = params.toString();
  return search ? `/history?${search}` : "/history";
}

function parseSearch(searchParams: URLSearchParams) {
  const rawScenario = searchParams.get("scenarioId")?.trim() ?? "";
  const parsedScenario = /^\d+$/.test(rawScenario)
    ? Number(rawScenario)
    : undefined;
  const rawResult = searchParams.get("result")?.trim().toUpperCase() ?? "";
  const result = RESULTS.has(rawResult as ExecutionResultFilter)
    ? (rawResult as ExecutionResultFilter)
    : undefined;
  const rawSort = searchParams.get("sort")?.trim().toLowerCase() ?? "recent";
  const sort = SORTS.has(rawSort as ExecutionHistorySort)
    ? (rawSort as ExecutionHistorySort)
    : "recent";
  const fromDate = searchParams.get("fromDate")?.trim() ?? "";
  const toDate = searchParams.get("toDate")?.trim() ?? "";
  const range = localDateRangeToIso(fromDate, toDate);

  const filters: ExecutionHistoryFilters = {
    scenarioId: parsedScenario,
    result,
    from: range.invalid ? undefined : range.from,
    to: range.invalid ? undefined : range.to,
    sort,
  };

  return {
    filters,
    fromDate,
    toDate,
    invalidRange: Boolean(range.invalid),
  };
}

export function meta() {
  return [{ title: "Execution history | Infracture" }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const parsed = parseSearch(url.searchParams);
  const executions = parsed.invalidRange
    ? {
        content: [],
        page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
      }
    : await getExecutionHistory(parsed.filters, 0, 10);
  return {
    executions,
    ...parsed,
    searchKey: url.search,
  };
}

function HistoryPage({
  aside,
  children,
}: {
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main>
          <section className="flex flex-wrap items-end justify-between gap-x-12 gap-y-4 pt-8 pb-7 sm:pt-14 sm:pb-10">
            <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-3">
              <h1 className="type-headline">Execution history</h1>
              <p className="max-w-[58ch] type-title text-muted-foreground">
                Your own runs with frozen designs and retained evidence. Editing
                a canvas or catalogue entry later never alters a past run.
              </p>
            </div>
            {aside}
          </section>
          {children}
        </main>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const revalidator = useRevalidator();

  return (
    <HistoryPage>
      {isUnauthorizedError(error) ? (
        <SessionExpiredView headingLevel="h2" />
      ) : (
        <RouteErrorView
          title="History unavailable"
          description="Your execution history could not be loaded. Try again in a moment."
          alert
          headingLevel="h2"
          onRetry={() => revalidator.revalidate()}
          retrying={revalidator.state === "loading"}
          actions={
            <Link
              to="/projects"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className: "px-4",
              })}
            >
              Go to your projects
            </Link>
          }
        />
      )}
    </HistoryPage>
  );
}

export default function ExecutionHistoryRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { executions, filters, fromDate, toDate, invalidRange, searchKey } =
    loaderData;
  const navigate = useNavigate();
  const total = executions.page.totalElements;
  const sort = filters.sort ?? "recent";
  const resultOption: ResultOption = filters.result ?? "ALL";
  const hasFilters = Boolean(
    filters.scenarioId !== undefined ||
      filters.result ||
      fromDate ||
      toDate ||
      sort !== "recent",
  );

  function updateQuery(
    patch: Partial<{
      scenarioId: number | undefined;
      result: ExecutionResultFilter | undefined;
      fromDate: string;
      toDate: string;
      sort: ExecutionHistorySort;
    }>,
  ) {
    const nextPath = historyPath({
      scenarioId:
        "scenarioId" in patch ? patch.scenarioId : filters.scenarioId,
      result: "result" in patch ? patch.result : filters.result,
      fromDate: patch.fromDate ?? fromDate,
      toDate: patch.toDate ?? toDate,
      sort: patch.sort ?? sort,
    });
    void navigate(nextPath, { replace: true });
  }

  return (
    <HistoryPage
      aside={
        total > 0 ? (
          <p className="type-small text-muted-foreground tabular-nums">
            {total === 1 ? "1 execution" : `${total} executions`}
          </p>
        ) : undefined
      }
    >
      <div
        role="search"
        aria-label="Filter execution history"
        className="mb-6 flex flex-col gap-2.5"
      >
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:flex lg:items-center">
            <Select
              value={resultOption}
              items={RESULT_LABELS}
              onValueChange={(nextResult) => {
                if (!nextResult || nextResult === resultOption) return;
                updateQuery({
                  result:
                    nextResult === "ALL"
                      ? undefined
                      : (nextResult as ExecutionResultFilter),
                });
              }}
            >
              <SelectTrigger
                aria-label="Result"
                className="h-10 w-full rounded-xl bg-card px-3 lg:w-48 data-[size=default]:h-10"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectItem value="ALL">{RESULT_LABELS.ALL}</SelectItem>
                <SelectItem value="COMPLETED">
                  {RESULT_LABELS.COMPLETED}
                </SelectItem>
                <SelectItem value="FAILED">{RESULT_LABELS.FAILED}</SelectItem>
                <SelectItem value="INTERRUPTED">
                  {RESULT_LABELS.INTERRUPTED}
                </SelectItem>
                <SelectItem value="ACTIVE">{RESULT_LABELS.ACTIVE}</SelectItem>
              </SelectContent>
            </Select>

            <label className="flex h-10 items-center gap-2 rounded-xl border border-input bg-card px-3 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                From
              </span>
              <input
                type="date"
                name="fromDate"
                aria-label="From"
                value={fromDate}
                onChange={(event) =>
                  updateQuery({ fromDate: event.target.value })
                }
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none dark:scheme-dark"
              />
            </label>

            <label className="flex h-10 items-center gap-2 rounded-xl border border-input bg-card px-3 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                To
              </span>
              <input
                type="date"
                name="toDate"
                aria-label="To"
                value={toDate}
                onChange={(event) =>
                  updateQuery({ toDate: event.target.value })
                }
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none dark:scheme-dark"
              />
            </label>

            {hasFilters && (
              <Link
                to="/history"
                className={buttonVariants({
                  variant: "ghost",
                  className: "h-10 rounded-xl px-3",
                })}
              >
                Reset
              </Link>
            )}
          </div>

          <div className="lg:ml-auto">
            <Select
              value={sort}
              items={SORT_LABELS}
              onValueChange={(nextSort) => {
                if (!nextSort || nextSort === sort) return;
                updateQuery({ sort: nextSort as ExecutionHistorySort });
              }}
            >
              <SelectTrigger
                aria-label="Order"
                className="h-10 w-full rounded-xl bg-card px-3 lg:w-48 data-[size=default]:h-10"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ArrowUpDownIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                <SelectItem value="recent">{SORT_LABELS.recent}</SelectItem>
                <SelectItem value="oldest">{SORT_LABELS.oldest}</SelectItem>
                <SelectItem value="longest">{SORT_LABELS.longest}</SelectItem>
                <SelectItem value="shortest">{SORT_LABELS.shortest}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {filters.scenarioId !== undefined && (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1 type-caption font-medium text-foreground">
              {`Scenario #${filters.scenarioId}`}
              <button
                type="button"
                onClick={() => updateQuery({ scenarioId: undefined })}
                aria-label="Clear scenario filter"
                className="rounded hover:text-destructive"
              >
                <XIcon className="size-3.5" />
              </button>
            </span>
          </div>
        )}
      </div>

      {invalidRange ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">Invalid date range</h2>
          <p role="alert" className="type-body text-muted-foreground">
            The start date must be on or before the end date.
          </p>
        </section>
      ) : total === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">
            {hasFilters ? "No matching executions" : "No executions yet"}
          </h2>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            {hasFilters
              ? "Adjust or reset your filters to inspect other runs."
              : "Run a scenario from your projects to record its design snapshot and evidence here."}
          </p>
          {hasFilters ? (
            <Link
              to="/history"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className: "px-4",
              })}
            >
              Clear filters
            </Link>
          ) : (
            <Link
              to="/projects"
              className={buttonVariants({ size: "lg", className: "px-4" })}
            >
              Go to projects
            </Link>
          )}
        </section>
      ) : (
        <PagedList
          key={`list:${searchKey}`}
          initialPage={executions}
          loadPage={(page) => getExecutionHistory(filters, page, 10)}
          noun="executions"
          listClassName="flex flex-col border-b"
          renderItem={(execution, shown) => (
            <ExecutionHistoryRow
              execution={execution}
              longestSeconds={Math.max(
                1,
                ...shown.map((run) => run.durationSeconds ?? 0),
              )}
              onFilterScenario={
                filters.scenarioId === undefined
                  ? (scenarioId) => updateQuery({ scenarioId })
                  : undefined
              }
            />
          )}
        />
      )}
    </HistoryPage>
  );
}
