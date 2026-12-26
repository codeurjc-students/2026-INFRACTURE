import { apiFetch } from "~/shared/api/api-fetch";
import type { WorkloadProfileDTO } from "../model/WorkloadProfileDTO";

let cachedProfiles: Promise<WorkloadProfileDTO[]> | null = null;

// Every load profile; the list is short and static for a backend build, so keep it in memory.
export function getWorkloadProfiles(): Promise<WorkloadProfileDTO[]> {
  if (!cachedProfiles) {
    cachedProfiles = apiFetch<WorkloadProfileDTO[]>(
      "/api/v1/workload-profiles",
    ).catch((error) => {
      cachedProfiles = null;
      throw error;
    });
  }
  return cachedProfiles;
}
