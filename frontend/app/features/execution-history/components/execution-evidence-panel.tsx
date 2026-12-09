import { CircleAlertIcon, InfoIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { describe } from "~/features/scenario-canvas/components/execution-activity";
import ExecutionMetrics from "~/features/scenario-canvas/components/execution-metrics";
import {
  counterReadings,
  formatCounter,
} from "~/features/scenario-canvas/execution-counters";
import { nodeView, toneText } from "~/features/scenario-canvas/execution-status";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";
import { useExecutionMetrics } from "~/features/scenario-canvas/use-execution-metrics";
import { getExecutionEventPage } from "../api/execution-history-service";
import { formatTimestamp } from "../history-format";
import type { ExecutionEventCategory } from "../model/ExecutionEventPageDTO";

interface FeedState {
  items: ExecutionEventDTO[];
  hasMore: boolean;
  nextAfter: number;
  expiredAt: string | null;
  retentionDays: number;
  loading: boolean;
  error: boolean;
  loadedOnce: boolean;
}

function EventCategoryFeed({
  projectId,
  scenarioId,
  execution,
  category,
  title,
  emptyLabel,
}: Readonly<{
  projectId: string;
  scenarioId: string;
  execution: ExecutionDTO;
  category: ExecutionEventCategory;
  title: string;
  emptyLabel: string;
}>) {
  const initialCategory =
    category === "LOGS"
      ? execution.evidence?.logs
      : execution.evidence?.events;
  const [feed, setFeed] = useState<FeedState>({
    items: [],
    hasMore: false,
    nextAfter: 0,
    expiredAt: initialCategory?.expiredAt ?? null,
    retentionDays: initialCategory?.retentionDays ?? (category === "LOGS" ? 7 : 30),
    loading: false,
    error: false,
    loadedOnce: false,
  });

  const load = useCallback(
    async (after: number, append: boolean) => {
      setFeed((current) => ({ ...current, loading: true, error: false }));
      try {
        const page = await getExecutionEventPage(
          projectId,
          scenarioId,
          execution.id,
          category,
          after,
          100,
        );
        setFeed((current) => {
          const seen = append
            ? new Set(current.items.map((item) => item.id))
            : new Set<number>();
          const merged = append
            ? [
                ...current.items,
                ...page.items.filter((item) => !seen.has(item.id)),
              ]
            : page.items;
          return {
            items: merged,
            hasMore: page.hasMore,
            nextAfter: page.nextAfter,
            expiredAt: page.expiredAt,
            retentionDays: page.retentionDays,
            loading: false,
            error: false,
            loadedOnce: true,
          };
        });
      } catch {
        setFeed((current) => ({
          ...current,
          loading: false,
          error: true,
        }));
      }
    },
    [projectId, scenarioId, execution.id, category],
  );

  useEffect(() => {
    void load(0, false);
  }, [load]);

  const names = new Map(
    execution.components.map((component) => [component.key, component.name]),
  );

  function source(event: ExecutionEventDTO) {
    if (event.componentKey) return names.get(event.componentKey) ?? "Component";
    return event.kind === "LOG" ? "Load" : "Experiment";
  }

  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-xl border bg-card p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-base font-semibold">{title}</h3>
        <span className="type-caption text-muted-foreground">
          Retained {feed.retentionDays} days after release
        </span>
      </div>

      {feed.expiredAt && (
        <Alert>
          <InfoIcon />
          <AlertTitle>{`${title} expired`}</AlertTitle>
          <AlertDescription>
            {`${title} were purged on ${formatTimestamp(feed.expiredAt)} under the ${feed.retentionDays}-day retention policy. The execution summary and design snapshot are preserved.`}
          </AlertDescription>
        </Alert>
      )}

      {feed.error && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>{`Could not load ${title.toLowerCase()}`}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>The previously loaded items are still here.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void load(feed.nextAfter, feed.loadedOnce)}
              disabled={feed.loading}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {feed.loading && !feed.loadedOnce && (
        <p role="status" className="flex items-center gap-2 type-small text-muted-foreground">
          <Spinner />
          {`Loading ${title.toLowerCase()}…`}
        </p>
      )}

      {feed.loadedOnce && !feed.expiredAt && feed.items.length === 0 && !feed.error && (
        <p className="type-small text-muted-foreground">
          {execution.phase === "RELEASED"
            ? emptyLabel
            : `None yet — execution is still ${execution.phase.toLowerCase()}.`}
        </p>
      )}

      {feed.items.length > 0 && (
        <ol
          aria-label={`${title} list`}
          className="flex max-h-96 flex-col gap-2.5 overflow-y-auto pr-1"
        >
          {feed.items.map((event) => (
            <li
              key={event.id}
              className="flex min-w-0 flex-col gap-0.5 border-b pb-2 last:border-b-0 last:pb-0"
            >
              <span className="flex flex-wrap gap-x-2 type-caption text-muted-foreground">
                <time dateTime={event.at} className="font-mono tabular-nums">
                  {formatTimestamp(event.at)}
                </time>
                <span>{source(event)}</span>
              </span>
              <span
                className={
                  event.kind === "LOG"
                    ? "font-mono text-xs break-words whitespace-pre-wrap"
                    : `type-small break-words ${
                        event.kind === "STATE" && event.status
                          ? toneText[nodeView(event.status).tone]
                          : ""
                      }`
                }
              >
                {describe(event)}
              </span>
            </li>
          ))}
        </ol>
      )}

      {feed.hasMore && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load(feed.nextAfter, true)}
            disabled={feed.loading}
          >
            {feed.loading ? "Loading…" : `Load more ${title.toLowerCase()}`}
          </Button>
        </div>
      )}
    </section>
  );
}

function RetainedMetricsBody({
  projectId,
  scenarioId,
  execution,
  onRetry,
}: Readonly<{
  projectId: string;
  scenarioId: string;
  execution: ExecutionDTO;
  onRetry: () => void;
}>) {
  const [metricsOpen, setMetricsOpen] = useState(true);
  const metricsSeries = useExecutionMetrics(
    projectId,
    scenarioId,
    execution.id,
    false,
  );
  const componentsWithCounters = (metricsSeries.metrics?.components ?? []).filter(
    (component) => component.counters.length > 0,
  );

  return (
    <>
      {metricsSeries.failed && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Could not load metrics</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>Metric readings could not be retrieved.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="overflow-hidden rounded-lg border">
        <ExecutionMetrics
          execution={execution}
          series={metricsSeries}
          open={metricsOpen}
          onOpenChange={setMetricsOpen}
        />
      </div>

      {componentsWithCounters.length > 0 &&
        metricsSeries.samples.length > 0 && (
          <div className="flex flex-col gap-3 pt-2">
            <h4 className="type-small font-medium text-muted-foreground">
              Component counters (last reading)
            </h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {componentsWithCounters.map((component) => {
                const values = counterReadings(
                  component,
                  metricsSeries.samples,
                );
                return (
                  <div key={component.key} className="rounded-lg border p-3">
                    <p className="type-small font-medium">{component.name}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 type-caption">
                      {values.map((entry) => (
                        <div key={entry.name} className="flex flex-col gap-0.5">
                          <dt className="text-muted-foreground">
                            {entry.label}
                          </dt>
                          <dd className="font-mono tabular-nums">
                            {formatCounter(entry)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                );
              })}
            </div>
          </div>
        )}
    </>
  );
}

export default function ExecutionEvidencePanel({
  projectId,
  scenarioId,
  execution,
}: Readonly<{
  projectId: string;
  scenarioId: string;
  execution: ExecutionDTO;
}>) {
  const [metricsAttempt, setMetricsAttempt] = useState(0);
  const metricsEvidence = execution.evidence?.metrics;
  const metricsExpiredAt = metricsEvidence?.expiredAt ?? null;
  const metricsRetentionDays = metricsEvidence?.retentionDays ?? 30;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <EventCategoryFeed
          projectId={projectId}
          scenarioId={scenarioId}
          execution={execution}
          category="EVENTS"
          title="Events"
          emptyLabel="No events were recorded for this execution."
        />
        <EventCategoryFeed
          projectId={projectId}
          scenarioId={scenarioId}
          execution={execution}
          category="LOGS"
          title="Logs"
          emptyLabel="No logs were collected for this execution."
        />
      </div>

      <section
        aria-label="Metrics"
        className="flex flex-col gap-3 rounded-xl border bg-card p-5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-base font-semibold">Metrics</h3>
          <span className="type-caption text-muted-foreground">
            Retained {metricsRetentionDays} days after release
          </span>
        </div>

        {metricsExpiredAt ? (
          <Alert>
            <InfoIcon />
            <AlertTitle>Metrics expired</AlertTitle>
            <AlertDescription>
              {`Metric samples were purged on ${formatTimestamp(metricsExpiredAt)} under the ${metricsRetentionDays}-day retention policy. The execution summary and design snapshot are preserved.`}
            </AlertDescription>
          </Alert>
        ) : (
          <RetainedMetricsBody
            key={metricsAttempt}
            projectId={projectId}
            scenarioId={scenarioId}
            execution={execution}
            onRetry={() => setMetricsAttempt((attempt) => attempt + 1)}
          />
        )}
      </section>
    </div>
  );
}
