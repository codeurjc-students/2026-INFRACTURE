// A node as it was frozen when Run reserved the execution, with what the backend last saw of it.
// status and response are null until the backend has seen the running node, or after events expire.
export interface ExecutedComponentDTO {
  key: string;
  name: string;
  type: string;
  contractVersion?: number;
  profile?: string;
  parameters?: Record<string, number>;
  status: "STARTING" | "HEALTHY" | "UNHEALTHY" | "EXITED" | null;
  response: string | null;
}
