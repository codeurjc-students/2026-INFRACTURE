import { getExecutionMetrics } from "~/features/scenario-canvas/api/execution-service";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";
import type {
  MetricComponentDTO,
  MetricSampleDTO,
} from "~/features/scenario-canvas/model/ExecutionMetricsDTO";
import {
  getExecutionDetail,
  getExecutionEventPage,
} from "./api/execution-history-service";
import type { ExecutionEventCategory } from "./model/ExecutionEventPageDTO";

// Seconds since the run was created.
type Timed<T> = T & { t: number };
export type RunEvent = Timed<ExecutionEventDTO>;
export type RunSample = Timed<MetricSampleDTO>;

// A run with everything it left, ready to draw.
export interface RunRecord {
  execution: ExecutionDTO;
  // In seconds. Until the run ends, up to the last thing known.
  length: number;
  events: RunEvent[];
  components: Map<string, MetricComponentDTO>;
  samples: Map<string, RunSample[]>;
  // Something could not be read, and trying again may bring it.
  incomplete: boolean;
}

export interface RunMetrics {
  components: MetricComponentDTO[];
  samples: MetricSampleDTO[];
}

const EVENTS_PER_PAGE = 200;

export function secondsSince(execution: ExecutionDTO, iso: string) {
  return (Date.parse(iso) - Date.parse(execution.createdAt)) / 1000;
}

export function toRunRecord(
  execution: ExecutionDTO,
  events: ExecutionEventDTO[] | null,
  metrics: RunMetrics | null,
): RunRecord {
  const startedAt = Date.parse(execution.createdAt);
  const timed = <T extends { at: string }>(item: T): Timed<T> => ({
    ...item,
    t: (Date.parse(item.at) - startedAt) / 1000,
  });
  const samples = new Map<string, RunSample[]>();
  for (const sample of metrics?.samples ?? []) {
    const own = samples.get(sample.componentKey);
    if (own) own.push(timed(sample));
    else samples.set(sample.componentKey, [timed(sample)]);
  }
  const timedEvents = (events ?? []).map(timed);
  const last = Math.max(
    1,
    timedEvents.at(-1)?.t ?? 0,
    ...[...samples.values()].map((own) => own.at(-1)!.t),
  );
  return {
    execution,
    length: Math.max(1, execution.durationSeconds ?? last),
    events: timedEvents,
    components: new Map(
      (metrics?.components ?? []).map((component) => [
        component.key,
        component,
      ]),
    ),
    samples,
    incomplete: events === null || metrics === null,
  };
}

// Reads one category page by page, and hands over each page as it comes.
export async function readEvents(
  { projectId, scenarioId }: { projectId: string; scenarioId: string },
  executionId: number,
  category: ExecutionEventCategory,
  after = 0,
  onPage?: (items: ExecutionEventDTO[], nextAfter: number) => void,
  shouldStop?: () => boolean,
) {
  const all: ExecutionEventDTO[] = [];
  let cursor = after;
  let more = true;
  while (more && !shouldStop?.()) {
    const page = await getExecutionEventPage(
      projectId,
      scenarioId,
      executionId,
      category,
      cursor,
      EVENTS_PER_PAGE,
    );
    if (shouldStop?.()) break;
    cursor = page.nextAfter;
    more = page.hasMore;
    all.push(...page.items);
    onPage?.(page.items, cursor);
  }
  return all;
}

export async function readMetrics(
  projectId: string,
  scenarioId: string,
  executionId: number,
  after = 0,
): Promise<RunMetrics> {
  const samples: MetricSampleDTO[] = [];
  let page = await getExecutionMetrics(
    projectId,
    scenarioId,
    executionId,
    after,
  );
  samples.push(...page.samples);
  while (page.hasMore) {
    page = await getExecutionMetrics(
      projectId,
      scenarioId,
      executionId,
      page.nextAfter,
    );
    samples.push(...page.samples);
  }
  return { components: page.components, samples };
}

// The design and the result are worth showing without the rest.
export async function loadRunRecord(
  route: { projectId: string; scenarioId: string },
  execution: ExecutionDTO,
) {
  const [events, metrics] = await Promise.all([
    readEvents(route, execution.id, "EVENTS").catch(() => null),
    readMetrics(route.projectId, route.scenarioId, execution.id).catch(
      () => null,
    ),
  ]);
  return toRunRecord(execution, events, metrics);
}

export function lastSampleIdOf(samples: Map<string, RunSample[]>) {
  let last = 0;
  for (const own of samples.values()) {
    const tail = own.at(-1);
    if (tail && tail.id > last) last = tail.id;
  }
  return last;
}

export function mergeRunMetrics(run: RunRecord, metrics: RunMetrics): RunRecord {
  if (metrics.samples.length === 0 && run.components.size > 0) return run;
  const startedAt = Date.parse(run.execution.createdAt);
  const samples = new Map<string, RunSample[]>();
  for (const [key, own] of run.samples) samples.set(key, own);
  let last = run.length;
  for (const sample of metrics.samples) {
    const next: RunSample = {
      ...sample,
      t: (Date.parse(sample.at) - startedAt) / 1000,
    };
    if (next.t > last) last = next.t;
    const existing = samples.get(sample.componentKey);
    if (existing) {
      if (existing.some((item) => item.id === next.id)) continue;
      const cloned =
        existing === run.samples.get(sample.componentKey)
          ? [...existing, next]
          : (existing.push(next), existing);
      samples.set(sample.componentKey, cloned);
    } else {
      samples.set(sample.componentKey, [next]);
    }
  }
  return {
    ...run,
    length:
      run.execution.phase === "RELEASED"
        ? Math.max(1, run.execution.durationSeconds ?? last)
        : Math.max(1, run.execution.durationSeconds ?? 0, last),
    components: new Map(
      metrics.components.map((component) => [component.key, component]),
    ),
    samples,
  };
}

// Appends one non-log event received over SSE, deduplicating by cursor id.
export function appendRunEvent(
  run: RunRecord,
  event: ExecutionEventDTO,
): RunRecord {
  if (event.kind === "LOG") return run;
  if (run.events.some((existing) => existing.id === event.id)) return run;
  const startedAt = Date.parse(run.execution.createdAt);
  const timed: RunEvent = {
    ...event,
    t: (Date.parse(event.at) - startedAt) / 1000,
  };
  return {
    ...run,
    length:
      run.execution.phase === "RELEASED"
        ? Math.max(run.length, run.execution.durationSeconds ?? timed.t)
        : Math.max(run.length, run.execution.durationSeconds ?? 0, timed.t),
    events: [...run.events, timed],
  };
}

// Updates the execution snapshot after a lifecycle or state event arrives over SSE.
export function mergeRunExecution(
  run: RunRecord,
  execution: ExecutionDTO,
): RunRecord {
  return {
    ...run,
    execution,
    length: Math.max(run.length, execution.durationSeconds ?? run.length),
  };
}

// The same run a while later: only what is new is read. The execution goes first, so the last reading of
// a finished run misses nothing.
export async function readOn(
  route: { projectId: string; scenarioId: string },
  run: RunRecord,
) {
  const { projectId, scenarioId } = route;
  const { id } = run.execution;
  const lastSampleId = lastSampleIdOf(run.samples);
  const execution = await getExecutionDetail(projectId, scenarioId, id);
  const [events, metrics] = await Promise.all([
    readEvents(route, id, "EVENTS", run.events.at(-1)?.id),
    readMetrics(projectId, scenarioId, id, lastSampleId),
  ]);
  const startedAt = Date.parse(execution.createdAt);
  const sameStart = execution.createdAt === run.execution.createdAt;
  const timed = <T extends { at: string }>(item: T): Timed<T> => ({
    ...item,
    t: (Date.parse(item.at) - startedAt) / 1000,
  });
  if (!sameStart) {
    const known = [...run.samples.values()].flat();
    return toRunRecord(execution, [...run.events, ...events], {
      components: metrics.components,
      samples: [...known, ...metrics.samples],
    });
  }
  const merged = mergeRunMetrics(mergeRunExecution(run, execution), metrics);
  const knownIds = new Set(merged.events.map((item) => item.id));
  const fresh = events
    .filter((item) => !knownIds.has(item.id))
    .map(timed);
  const timedEvents = fresh.length > 0 ? [...merged.events, ...fresh] : merged.events;
  const lastEvent = timedEvents.at(-1)?.t ?? 0;
  return {
    ...merged,
    length: Math.max(1, execution.durationSeconds ?? Math.max(merged.length, lastEvent)),
    events: timedEvents,
    incomplete: false,
  };
}
