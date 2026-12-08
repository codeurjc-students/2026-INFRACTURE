import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import type { TemplateContractDTO } from "~/features/component-catalogue/model/TemplateContractDTO";
import type { WorkloadProfileDTO } from "~/features/component-catalogue/model/WorkloadProfileDTO";

type Profile = TemplateContractDTO["profiles"][number];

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
          parameters: parameters.map(({ name, min, max }) => ({
            name,
            min,
            max,
          })),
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
  parameters: [{ name: "responseDelayMs", min: 0, max: 5000 }],
  ports: [
    { name: "cache", label: "Cache", accepts: ["KEY_VALUE"], min: 1, max: 1 },
    {
      name: "database",
      label: "Database",
      accepts: ["SQL_DATABASE"],
      min: 1,
      max: 1,
    },
  ],
  capabilities: ["HTTP", "RESOURCE_READ", "RESOURCE_WRITE"],
};

export const queueProducer: Profile = {
  name: "QUEUE_PRODUCER",
  parameters: [{ name: "responseDelayMs", min: 0, max: 5000 }],
  ports: [
    {
      name: "queue",
      label: "Publishes to",
      accepts: ["MESSAGE_BROKER"],
      min: 1,
      max: 1,
    },
  ],
  capabilities: ["HTTP", "TASK_CREATE"],
};

export const httpService = template(
  "http-service",
  "HTTP Service",
  "HTTP_SERVICE",
  "STATELESS",
  [{ name: "responseDelayMs", min: 0, max: 5000, initial: 0 }],
  ["HTTP"],
  [cacheAside, queueProducer],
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
    version: 2,
    profiles: [
      {
        name: "CONSUMER",
        parameters: [
          { name: "processingMs", min: 0, max: 5000 },
          { name: "failurePercent", min: 0, max: 100 },
          { name: "maxAttempts", min: 1, max: 5 },
        ],
        ports: [
          {
            name: "queue",
            label: "Consumes from",
            accepts: ["MESSAGE_BROKER"],
            min: 1,
            max: 1,
          },
          {
            name: "result",
            label: "Writes results to",
            accepts: ["SQL_DATABASE", "KEY_VALUE"],
            min: 0,
            max: 1,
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
          { name: "healthCheckIntervalMs", min: 500, max: 30000 },
          { name: "unhealthyThreshold", min: 1, max: 10 },
          { name: "healthyThreshold", min: 1, max: 10 },
        ],
        ports: [
          {
            name: "backends",
            label: "Backends",
            accepts: ["HTTP"],
            min: 1,
            max: 10,
          },
        ],
        capabilities: ["HTTP"],
      },
      {
        name: "LEAST_CONNECTIONS",
        parameters: [
          { name: "healthCheckIntervalMs", min: 500, max: 30000 },
          { name: "unhealthyThreshold", min: 1, max: 10 },
          { name: "healthyThreshold", min: 1, max: 10 },
        ],
        ports: [
          {
            name: "backends",
            label: "Backends",
            accepts: ["HTTP"],
            min: 1,
            max: 10,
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

// Load profiles, as GET /workload-profiles returns them.
export const constantHttp: WorkloadProfileDTO = {
  name: "CONSTANT_HTTP",
  version: 1,
  parameters: [
    { name: "requestsPerSecond", min: 1, max: 50 },
    { name: "virtualUsers", min: 1, max: 20 },
    { name: "durationSeconds", min: 10, max: 600 },
  ],
  seed: { name: "seed", min: 0, max: 2147483647 },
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
  version: 1,
  parameters: [
    { name: "requestsPerSecond", min: 1, max: 50 },
    { name: "virtualUsers", min: 1, max: 20 },
    { name: "durationSeconds", min: 10, max: 600 },
    { name: "datasetSize", min: 1, max: 100 },
  ],
  seed: { name: "seed", min: 0, max: 2147483647 },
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
  version: 1,
  parameters: [
    { name: "requestsPerSecond", min: 1, max: 50 },
    { name: "virtualUsers", min: 1, max: 20 },
    { name: "durationSeconds", min: 10, max: 600 },
    { name: "datasetSize", min: 1, max: 100 },
    { name: "readWeight", min: 0, max: 100 },
    { name: "createWeight", min: 0, max: 100 },
    { name: "updateWeight", min: 0, max: 100 },
  ],
  seed: { name: "seed", min: 0, max: 2147483647 },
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
  parameters: [
    { name: "requestsPerSecond", min: 1, max: 50 },
    { name: "virtualUsers", min: 1, max: 20 },
    { name: "durationSeconds", min: 10, max: 600 },
  ],
  seed: { name: "seed", min: 0, max: 2147483647 },
  requires: ["HTTP", "TASK_CREATE"],
  initialParameters: {
    requestsPerSecond: 5,
    virtualUsers: 2,
    durationSeconds: 60,
  },
  parameterSums: [],
};
