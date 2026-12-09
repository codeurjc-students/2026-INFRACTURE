import type { Route } from "./+types/execution-detail";
import { ArrowLeftIcon, ArrowRightIcon, ClockIcon } from "lucide-react";
import { Link } from "react-router";
import AppHeader from "~/components/app-header";
import { buttonVariants } from "~/components/ui/button";
import { getExecutionDetail } from "~/features/execution-history/api/execution-history-service";
import ExecutionEvidencePanel from "~/features/execution-history/components/execution-evidence-panel";
import {
  executionOutcomeView,
  formatDuration,
  formatTimestamp,
} from "~/features/execution-history/history-format";
import {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import ComponentIcon, {
  formatComponentType,
} from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  loadView,
  nodeView,
  toneText,
} from "~/features/scenario-canvas/execution-status";

const BYTES_PER_MIB = 1024 * 1024;

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.execution
    ? `${loaderData.execution.scenarioName ?? "Execution"} #${loaderData.execution.id}`
    : "Execution";
  return [{ title: `${title} | Infracture` }];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const execution = await loadOrNotFound(
    getExecutionDetail(params.projectId, params.scenarioId, params.executionId),
  );
  return {
    projectId: params.projectId,
    scenarioId: params.scenarioId,
    execution,
  };
}

export function ErrorBoundary() {
  return <DetailsError subject="Execution" />;
}

export default function ExecutionDetailRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projectId, scenarioId, execution } = loaderData;
  const outcome = executionOutcomeView(execution);
  const loadStatus = loadView(execution);
  const eventsExpired = execution.evidence?.events?.expiredAt != null;
  const planNodes = new Map(
    (execution.plan?.nodes ?? []).map((node) => [node.key, node]),
  );
  const componentNames = new Map(
    execution.components.map((component) => [component.key, component.name]),
  );
  const connections = execution.connections ?? [];

  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="flex flex-col gap-8 pt-6 sm:pt-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              to="/history"
              className="inline-flex items-center gap-1.5 type-small text-muted-foreground no-underline hover:text-foreground"
            >
              <ArrowLeftIcon aria-hidden="true" className="size-4" />
              Back to history
            </Link>
            <Link
              to={`/projects/${projectId}/scenarios/${scenarioId}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Open current scenario
            </Link>
          </div>

          <section
            aria-label="Execution summary"
            className="flex flex-col gap-4 rounded-xl border bg-card p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <p className="type-caption text-muted-foreground">
                  {`Execution #${execution.id} · Frozen revision ${execution.scenarioRevision}`}
                </p>
                <h1 className="type-headline">
                  {execution.scenarioName ?? `Scenario #${execution.scenarioId}`}
                </h1>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-small font-medium ${toneText[outcome.tone]}`}
              >
                <StatusIcon tone={outcome.tone} />
                {outcome.label}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-4 pt-2 sm:grid-cols-4">
              <div>
                <dt className="type-caption text-muted-foreground">Started</dt>
                <dd className="type-small tabular-nums">
                  {formatTimestamp(execution.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="type-caption text-muted-foreground">Ended</dt>
                <dd className="type-small tabular-nums">
                  {execution.releasedAt
                    ? formatTimestamp(execution.releasedAt)
                    : "Still active"}
                </dd>
              </div>
              <div>
                <dt className="type-caption text-muted-foreground">Duration</dt>
                <dd className="inline-flex items-center gap-1 type-small tabular-nums">
                  <ClockIcon aria-hidden="true" className="size-3.5" />
                  {formatDuration(execution.durationSeconds)}
                </dd>
              </div>
              <div>
                <dt className="type-caption text-muted-foreground">Phase</dt>
                <dd className="font-mono type-small">{execution.phase}</dd>
              </div>
            </dl>

            {execution.failureReason && (
              <p role="alert" className="type-small text-destructive">
                {`Failure reason: ${execution.failureReason}`}
              </p>
            )}
            {execution.interruptedAt && (
              <p className="type-small text-degraded-text">
                {`Interrupted by a backend restart on ${formatTimestamp(execution.interruptedAt)} while ${execution.interruptedPhase ?? "active"}.`}
              </p>
            )}
            {execution.cleanupFailures > 0 && execution.cleanupError && (
              <p className="type-small text-destructive">
                {`Cleanup error (${execution.cleanupFailures} failed attempts): ${execution.cleanupError}`}
              </p>
            )}
          </section>

          <section
            aria-label="Executed design snapshot"
            className="flex flex-col gap-5"
          >
            <div className="flex flex-col gap-1">
              <h2 className="type-page-title">Executed design snapshot</h2>
              <p className="type-small text-muted-foreground">
                Immutable names, profiles, parameters, contract versions and
                connections recorded when this run was reserved.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {execution.components.map((component) => {
                const planNode = planNodes.get(component.key);
                const statusView = component.status
                  ? nodeView(component.status)
                  : null;
                const params = Object.entries(component.parameters ?? {});
                return (
                  <article
                    key={component.key}
                    className="flex flex-col gap-3 rounded-xl border bg-card p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent">
                          <ComponentIcon
                            type={component.type}
                            className="size-4"
                          />
                        </span>
                        <div>
                          <h3 className="font-display text-base font-semibold">
                            {component.name}
                          </h3>
                          <p className="type-caption text-muted-foreground">
                            {`${formatComponentType(component.type)} · ${component.profile ?? "—"} · contract v${component.contractVersion ?? 1}`}
                          </p>
                        </div>
                      </div>
                      {statusView ? (
                        <span
                          className={`inline-flex items-center gap-1 type-caption font-medium ${toneText[statusView.tone]}`}
                        >
                          <StatusIcon tone={statusView.tone} />
                          {statusView.label}
                        </span>
                      ) : (
                        <span className="type-caption text-muted-foreground">
                          {eventsExpired ? "Status expired" : "Not observed"}
                        </span>
                      )}
                    </div>

                    {params.length > 0 && (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t pt-2.5 type-caption">
                        {params.map(([key, value]) => (
                          <div key={key}>
                            <dt className="text-muted-foreground">{key}</dt>
                            <dd className="font-mono tabular-nums">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {planNode && (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t pt-2.5 type-caption">
                        <div className="col-span-2">
                          <dt className="text-muted-foreground">Image</dt>
                          <dd className="font-mono break-all">
                            {planNode.container.image}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">CPU limit</dt>
                          <dd className="font-mono tabular-nums">
                            {`${planNode.limits.cpus * 100}%`}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">
                            Memory limit
                          </dt>
                          <dd className="font-mono tabular-nums">
                            {`${Math.round(planNode.limits.memoryBytes / BYTES_PER_MIB)} MiB`}
                          </dd>
                        </div>
                      </dl>
                    )}

                    {component.response && (
                      <p className="border-t pt-2 font-mono text-xs break-words text-muted-foreground">
                        {`Probe response: ${component.response}`}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>

            <div className="rounded-xl border bg-card p-4">
              <h3 className="font-display text-base font-semibold">
                Frozen connections
              </h3>
              {connections.length === 0 ? (
                <p className="mt-2 type-small text-muted-foreground">
                  No connections between components in this revision.
                </p>
              ) : (
                <ul className="mt-3 flex flex-col gap-2">
                  {connections.map((connection) => (
                    <li
                      key={`${connection.sourceKey}:${connection.port}:${connection.targetKey}`}
                      className="flex flex-wrap items-center gap-2 type-small"
                    >
                      <span className="font-medium">
                        {componentNames.get(connection.sourceKey) ??
                          connection.sourceKey}
                      </span>
                      <span className="rounded bg-accent px-2 py-0.5 font-mono text-xs">
                        {connection.port}
                      </span>
                      <ArrowRightIcon
                        aria-hidden="true"
                        className="size-3.5 text-muted-foreground"
                      />
                      <span className="font-medium">
                        {componentNames.get(connection.targetKey) ??
                          connection.targetKey}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {execution.workload && (
              <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold">
                      Frozen workload
                    </h3>
                    <p className="type-caption text-muted-foreground">
                      {`${execution.workload.profile} · contract v${execution.workload.contractVersion} · target ${componentNames.get(execution.workload.targetKey) ?? execution.workload.targetKey} · seed ${execution.workload.seed}`}
                    </p>
                  </div>
                  {loadStatus && (
                    <span
                      className={`inline-flex items-center gap-1 type-small font-medium ${toneText[loadStatus.tone]}`}
                    >
                      <StatusIcon tone={loadStatus.tone} />
                      {loadStatus.label}
                    </span>
                  )}
                </div>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t pt-2.5 type-caption sm:grid-cols-4">
                  {Object.entries(execution.workload.parameters).map(
                    ([key, value]) => (
                      <div key={key}>
                        <dt className="text-muted-foreground">{key}</dt>
                        <dd className="font-mono tabular-nums">{value}</dd>
                      </div>
                    ),
                  )}
                </dl>

                {execution.workload.summary ? (
                  <div className="border-t pt-2.5">
                    {execution.workload.completed === false && (
                      <p className="mb-2 type-small text-degraded-text">
                        Incomplete load: stopped before its full configured
                        duration.
                      </p>
                    )}
                    <dl className="grid grid-cols-2 gap-3 type-caption sm:grid-cols-5">
                      <div>
                        <dt className="text-muted-foreground">Requests</dt>
                        <dd className="font-mono tabular-nums">
                          {execution.workload.summary.requests ?? "No reading"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">
                          Failed requests
                        </dt>
                        <dd className="font-mono tabular-nums">
                          {execution.workload.summary.failedRequests ??
                            "No reading"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">
                          Dropped iterations
                        </dt>
                        <dd className="font-mono tabular-nums">
                          {execution.workload.summary.droppedIterations ??
                            "No reading"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Avg latency</dt>
                        <dd className="font-mono tabular-nums">
                          {execution.workload.summary.averageLatencyMs != null
                            ? `${execution.workload.summary.averageLatencyMs.toFixed(1)} ms`
                            : "No reading"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">p95 latency</dt>
                        <dd className="font-mono tabular-nums">
                          {execution.workload.summary.p95LatencyMs != null
                            ? `${execution.workload.summary.p95LatencyMs.toFixed(1)} ms`
                            : "No reading"}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <p className="border-t pt-2.5 type-small text-muted-foreground">
                    No load summary was collected for this execution.
                  </p>
                )}
              </div>
            )}
          </section>

          <section aria-label="Evidence" className="flex flex-col gap-4">
            <h2 className="type-page-title">Retained evidence</h2>
            <ExecutionEvidencePanel
              projectId={projectId}
              scenarioId={scenarioId}
              execution={execution}
            />
          </section>
        </main>
      </div>
    </div>
  );
}
