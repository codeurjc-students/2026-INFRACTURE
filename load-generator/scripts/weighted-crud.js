// WEIGHTED_CRUD: reproducible read/create/update mix with bounded per-VU created-item reuse.
// Operation sequence and payloads depend solely on (RANDOM_SEED, iterationInTest); reuse of created
// ids depends on run-time VU scheduling and database identity order when CREATE_WEIGHT > 0.
import http from "k6/http";
import exec from "k6/execution";
import { Rate, Trend } from "k6/metrics";
import { arrivalRateOptions, baseUrl, integer, summary } from "./lib/load.js";
import {
  CRUD_OPERATIONS,
  createState,
  parseCreatedId,
  planIteration,
  retainId,
  validateWeights,
} from "./lib/crud.js";

const target = baseUrl();
const datasetSize = integer("DATASET_SIZE");
const seed = integer("RANDOM_SEED");
const weights = {
  read: integer("READ_WEIGHT"),
  create: integer("CREATE_WEIGHT"),
  update: integer("UPDATE_WEIGHT"),
};
validateWeights(weights);

// GET and PUT succeed only on 200; POST overrides this per request with 201.
http.setResponseCallback(http.expectedStatuses(200));
const expectCreated = http.expectedStatuses(201);
const jsonHeaders = { "Content-Type": "application/json" };

const opMetrics = {
  read: {
    failed: new Rate("op_read_failed"),
    duration: new Trend("op_read_duration", true),
  },
  create: {
    failed: new Rate("op_create_failed"),
    duration: new Trend("op_create_duration", true),
  },
  update: {
    failed: new Rate("op_update_failed"),
    duration: new Trend("op_update_duration", true),
  },
};

// Isolated per VU: k6 executes one JS runtime per virtual user.
const state = createState();

export const options = arrivalRateOptions();

export default function () {
  const step = planIteration({
    seed,
    iteration: exec.scenario.iterationInTest,
    datasetSize,
    weights,
    state,
  });

  let response;
  let expectedStatus;
  if (step.operation === "read") {
    expectedStatus = 200;
    response = http.get(`${target}/items/${step.id}`, {
      timeout: "10s",
      tags: { name: "GET /items/{id}", op: "read" },
    });
  } else if (step.operation === "create") {
    expectedStatus = 201;
    response = http.post(`${target}/items`, JSON.stringify(step.payload), {
      timeout: "10s",
      headers: jsonHeaders,
      responseType: "text",
      responseCallback: expectCreated,
      tags: { name: "POST /items", op: "create" },
    });
    if (response.status === 201) {
      const createdId = parseCreatedId(response.body);
      if (createdId !== null) {
        retainId(state, createdId);
      }
    }
  } else {
    expectedStatus = 200;
    response = http.put(
      `${target}/items/${step.id}`,
      JSON.stringify(step.payload),
      {
        timeout: "10s",
        headers: jsonHeaders,
        tags: { name: "PUT /items/{id}", op: "update" },
      },
    );
  }

  const metrics = opMetrics[step.operation];
  metrics.failed.add(response.status !== expectedStatus);
  if (response.status !== 0) {
    metrics.duration.add(response.timings.duration);
  }
}

export function handleSummary(data) {
  return summary(data, CRUD_OPERATIONS);
}
