import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type {
  ExecutionEventCategory,
  ExecutionEventPageDTO,
} from "../model/ExecutionEventPageDTO";
import type {
  ExecutionHistorySort,
  ExecutionResultFilter,
  ExecutionSummaryDTO,
} from "../model/ExecutionSummaryDTO";

export interface ExecutionHistoryFilters {
  scenarioId?: number;
  result?: ExecutionResultFilter;
  from?: string;
  to?: string;
  sort?: ExecutionHistorySort;
}

export function getExecutionHistory(
  filters: ExecutionHistoryFilters = {},
  page = 0,
  size = 10,
): Promise<PageDTO<ExecutionSummaryDTO>> {
  const params = new URLSearchParams({
    page: String(page),
    size: String(size),
  });
  if (filters.scenarioId !== undefined) {
    params.set("scenarioId", String(filters.scenarioId));
  }
  if (filters.result) {
    params.set("result", filters.result);
  }
  if (filters.from) {
    params.set("from", filters.from);
  }
  if (filters.to) {
    params.set("to", filters.to);
  }
  if (filters.sort) {
    params.set("sort", filters.sort);
  }
  return apiFetch<PageDTO<ExecutionSummaryDTO>>(
    `/api/v1/executions?${params.toString()}`,
  );
}

export function getExecutionDetail(
  projectId: string | number,
  scenarioId: string | number,
  executionId: string | number,
): Promise<ExecutionDTO> {
  return apiFetch<ExecutionDTO>(
    `/api/v1/projects/${encodeURIComponent(String(projectId))}/scenarios/${encodeURIComponent(String(scenarioId))}/executions/${encodeURIComponent(String(executionId))}`,
  );
}

export function getExecutionEventPage(
  projectId: string | number,
  scenarioId: string | number,
  executionId: string | number,
  category: ExecutionEventCategory,
  after = 0,
  limit = 100,
): Promise<ExecutionEventPageDTO> {
  const params = new URLSearchParams({
    category,
    after: String(after),
    limit: String(limit),
  });
  return apiFetch<ExecutionEventPageDTO>(
    `/api/v1/projects/${encodeURIComponent(String(projectId))}/scenarios/${encodeURIComponent(String(scenarioId))}/executions/${encodeURIComponent(String(executionId))}/event-page?${params.toString()}`,
  );
}
