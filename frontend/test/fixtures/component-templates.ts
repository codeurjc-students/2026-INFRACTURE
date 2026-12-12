import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import type {
  ParameterContractDTO,
  TemplateContractDTO,
} from "~/features/component-catalogue/model/TemplateContractDTO";
import type { WorkloadProfileDTO } from "~/features/component-catalogue/model/WorkloadProfileDTO";

type Profile = TemplateContractDTO["profiles"][number];

function param(
  name: string,
  min: number,
  max: number,
  defaultValue: number,
  label = name,
  unit: string | null = null,
  description = `${label} parameter.`,
): ParameterContractDTO {
  return { name, label, unit, description, min, max, defaultValue };
}

export function template(
  key: string,
  name: string,
  type: string,
  profile = "DEFAULT",
  parameters: {
    name: string;
    min: number;
    max: number;
    initial: number;
    label?: string;
    unit?: string | null;
    description?: string;
  }[] = [],
  capabilities: string[] = [],
  otherProfiles: Profile[] = [],
): ComponentTemplateDTO {
  return {
    key,
    name,
    type,
    contract: {
      version: 1,
      profiles: [
        {
          name: profile,
          parameters: parameters.map(
            ({ name, min, max, initial, label, unit, description }) =>
              param(name, min, max, initial, label, unit ?? null, description),
          ),
          ports: [],
          capabilities,
        },
        ...otherProfiles,
      ],
    },
    initialConfiguration: {
      profile,
      parameters: Object.fromEntries(
        parameters.map(({ name, initial }) => [name, initial]),
      ),
    },
  };
}

// Same ports and capabilities as the backend contract.
export const cacheAside: Profile = {
  name: "CACHE_ASIDE",
  parameters: [
    param(
      "responseDelayMs",
      0,
      5000,
      0,
      "Response delay",
      "ms",
      "Fixed wait added to every request before responding.",
    ),
    param(
      "cacheTtlSeconds",
      1,
      600,
      60,
      "Cache TTL",
      "s",
      "Seconds a cached item stays in Redis before expiring.",
    ),
  ],
  ports: [
    {
      name: "cache",
      label: "Cache",
      accepts: ["KEY_VALUE"],
      min: 1,
      max: 1,
      forwardsCapabilities: false,
    },
    {
      name: "database",
      label: "Database",
      accepts: ["SQL_DATABASE"],
      min: 1,
      max: 1,
      forwardsCapabilities: false,
    },
  ],
  capabilities: ["HTTP", "RESOURCE_READ", "RESOURCE_WRITE"],
};

export const queueProducer: Profile = {
  name: "QUEUE_PRODUCER",
  parameters: [
    param(
      "responseDelayMs",
      0,
      5000,
      0,
      "Response delay",
      "ms",
      "Fixed wait added to every request before responding.",
    ),
  ],
  ports: [
    {
      name: "queue",
      label: "Publishes to",
      accepts: ["MESSAGE_BROKER"],
      min: 1,
      max: 1,
      forwardsCapabilities: false,
    },
  ],
  capabilities: ["HTTP", "TASK_CREATE"],
};

export const downstreamHttp: Profile = {
  name: "DOWNSTREAM_HTTP",
  parameters: [
    param(
      "responseDelayMs",
      0,
      5000,
      0,
      "Response delay",
      "ms",
      "Fixed wait added to every request before responding.",
    ),
    param(
      "downstreamTimeoutMs",
      100,
      9000,
      3000,
      "Downstream timeout",
      "ms",
      "Maximum wait for the downstream service before returning 504.",
    ),
  ],
  ports: [
    {
      name: "downstream",
      label: "Calls",
      accepts: ["HTTP"],
      min: 1,
      max: 1,
      forwardsCapabilities: true,
    },
  ],
  capabilities: ["HTTP"],
};

export const httpService = template(
  "http-service",
  "HTTP Service",
  "HTTP_SERVICE",
  "STATELESS",
  [
    {
      name: "responseDelayMs",
      label: "Response delay",
      unit: "ms",
      description: "Fixed wait added to every request before responding.",
      min: 0,
      max: 5000,
      initial: 0,
    },
  ],
  ["HTTP"],
  [cacheAside, queueProducer, downstreamHttp],
);

export const redis = template(
  "redis",
  "Redis",
  "REDIS",
  "DEFAULT",
  [],
  ["KEY_VALUE"],
);

export const postgresql = template(
  "postgresql",
  "PostgreSQL",
  "POSTGRESQL",
  "DEFAULT",
  [],
  ["SQL_DATABASE"],
);

export const rabbitmq = template(
  "rabbitmq",
  "RabbitMQ",
  "RABBITMQ",
  "DEFAULT",
  [],
  ["MESSAGE_BROKER"],
);

export const worker: ComponentTemplateDTO = {
  key: "worker",
  name: "Worker",
  type: "WORKER",
  contract: {
    version: 3,
    profiles: [
      {
        name: "CONSUMER",
        parameters: [
          param(
            "processingMs",
            0,
            5000,
            100,
            "Processing time",
            "ms",
            "Simulated duration to process each task before acknowledging it.",
          ),
          param(
            "concurrency",
            1,
            20,
            1,
            "Concurrency",
            null,
            "Number of tasks this worker processes in parallel.",
          ),
          param(
            "failurePercent",
            0,
            100,
            0,
            "Failure rate",
            "%",
            "Percentage of task attempts that fail and trigger retries.",
          ),
          param(
            "maxAttempts",
            1,
            5,
            3,
            "Max attempts",
            null,
            "Total attempts per task before routing it to the failed queue.",
          ),
        ],
        ports: [
          {
            name: "queue",
            label: "Consumes from",
            accepts: ["MESSAGE_BROKER"],
            min: 1,
            max: 1,
            forwardsCapabilities: false,
          },
          {
            name: "result",
            label: "Writes results to",
            accepts: ["SQL_DATABASE", "KEY_VALUE"],
            min: 0,
            max: 1,
            forwardsCapabilities: false,
          },
        ],
        capabilities: [],
      },
    ],
  },
  initialConfiguration: {
    profile: "CONSUMER",
    parameters: {
      processingMs: 100,
      concurrency: 1,
      failurePercent: 0,
      maxAttempts: 3,
    },
  },
};

export const loadBalancer: ComponentTemplateDTO = {
  key: "load-balancer",
  name: "Load Balancer",
  type: "LOAD_BALANCER",
  contract: {
    version: 1,
    profiles: [
      {
        name: "ROUND_ROBIN",
        parameters: [
          param(
            "healthCheckIntervalMs",
            500,
            30000,
            2000,
            "Health check interval",
            "ms",
            "Milliseconds between active health probes to each backend.",
          ),
          param(
            "unhealthyThreshold",
            1,
            10,
            2,
            "Unhealthy threshold",
            null,
            "Consecutive failed checks before removing a backend from rotation.",
          ),
          param(
            "healthyThreshold",
            1,
            10,
            2,
            "Healthy threshold",
            null,
            "Consecutive successful checks before returning a backend to rotation.",
          ),
        ],
        ports: [
          {
            name: "backends",
            label: "Backends",
            accepts: ["HTTP"],
            min: 1,
            max: 10,
            forwardsCapabilities: true,
          },
        ],
        capabilities: ["HTTP"],
      },
      {
        name: "LEAST_CONNECTIONS",
        parameters: [
          param(
            "healthCheckIntervalMs",
            500,
            30000,
            2000,
            "Health check interval",
            "ms",
            "Milliseconds between active health probes to each backend.",
          ),
          param(
            "unhealthyThreshold",
            1,
            10,
            2,
            "Unhealthy threshold",
            null,
            "Consecutive failed checks before removing a backend from rotation.",
          ),
          param(
            "healthyThreshold",
            1,
            10,
            2,
            "Healthy threshold",
            null,
            "Consecutive successful checks before returning a backend to rotation.",
          ),
        ],
        ports: [
          {
            name: "backends",
            label: "Backends",
            accepts: ["HTTP"],
            min: 1,
            max: 10,
            forwardsCapabilities: true,
          },
        ],
        capabilities: ["HTTP"],
      },
    ],
  },
  initialConfiguration: {
    profile: "ROUND_ROBIN",
    parameters: {
      healthCheckIntervalMs: 2000,
      unhealthyThreshold: 2,
      healthyThreshold: 2,
    },
  },
};

export function toContract(
  candidate: ComponentTemplateDTO,
): ComponentTypeContractDTO {
  return {
    type: candidate.type,
    version: candidate.contract.version,
    profiles: candidate.contract.profiles,
  };
}

export const componentContracts: ComponentTypeContractDTO[] = [
  httpService,
  worker,
  postgresql,
  redis,
  rabbitmq,
  loadBalancer,
].map(toContract);

const workloadSeed = param(
  "seed",
  0,
  2147483647,
  0,
  "Random seed",
  null,
  "Fixed number that reproduces the same request sequence.",
);

// Load profiles, as GET /workload-profiles returns them.
export const constantHttp: WorkloadProfileDTO = {
  name: "CONSTANT_HTTP",
  version: 1,
  parameters: [
    param(
      "requestsPerSecond",
      1,
      50,
      5,
      "Requests per second",
      "req/s",
      "Target arrival rate of HTTP requests sent to the target node.",
    ),
    param(
      "virtualUsers",
      1,
      20,
      2,
      "Virtual users",
      "VUs",
      "Maximum requests kept in flight at the same time.",
    ),
    param(
      "durationSeconds",
      10,
      600,
      60,
      "Duration",
      "s",
      "Total time the load generator sends traffic.",
    ),
  ],
  seed: workloadSeed,
  requires: ["HTTP"],
  initialParameters: {
    requestsPerSecond: 5,
    virtualUsers: 2,
    durationSeconds: 60,
  },
  parameterSums: [],
};

export const repeatedRead: WorkloadProfileDTO = {
  name: "REPEATED_READ",
  version: 2,
  parameters: [
    ...constantHttp.parameters,
    param(
      "datasetSize",
      1,
      1000,
      10,
      "Dataset size",
      "items",
      "Number of seeded items (1..N) targeted by repeated reads.",
    ),
  ],
  seed: workloadSeed,
  requires: ["HTTP", "RESOURCE_READ"],
  initialParameters: {
    requestsPerSecond: 5,
    virtualUsers: 2,
    durationSeconds: 60,
    datasetSize: 10,
  },
  parameterSums: [],
};

export const weightedCrud: WorkloadProfileDTO = {
  name: "WEIGHTED_CRUD",
  version: 2,
  parameters: [
    ...repeatedRead.parameters,
    param(
      "readWeight",
      0,
      100,
      60,
      "Read weight",
      "%",
      "Share of GET /items/{id} requests (weights must sum to 100).",
    ),
    param(
      "createWeight",
      0,
      100,
      20,
      "Create weight",
      "%",
      "Share of POST /items requests (weights must sum to 100).",
    ),
    param(
      "updateWeight",
      0,
      100,
      20,
      "Update weight",
      "%",
      "Share of PUT /items/{id} requests (weights must sum to 100).",
    ),
  ],
  seed: workloadSeed,
  requires: ["HTTP", "RESOURCE_READ", "RESOURCE_WRITE"],
  initialParameters: {
    requestsPerSecond: 5,
    virtualUsers: 2,
    durationSeconds: 60,
    datasetSize: 10,
    readWeight: 60,
    createWeight: 20,
    updateWeight: 20,
  },
  parameterSums: [
    { fields: ["readWeight", "createWeight", "updateWeight"], target: 100 },
  ],
};

export const taskProducer: WorkloadProfileDTO = {
  name: "TASK_PRODUCER",
  version: 1,
  parameters: [...constantHttp.parameters],
  seed: workloadSeed,
  requires: ["HTTP", "TASK_CREATE"],
  initialParameters: {
    requestsPerSecond: 5,
    virtualUsers: 2,
    durationSeconds: 60,
  },
  parameterSums: [],
};
