import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  arrivalRateOptions,
  baseUrl,
  integer,
  summary,
} from "../scripts/lib/load.js";
import {
  CRUD_OPERATIONS,
  MAX_RETAINED_IDS,
  createState,
  parseCreatedId,
  pickOperation,
  planIteration,
  retainId,
  validateWeights,
} from "../scripts/lib/crud.js";
import { iterationRandom, pickItemId } from "../scripts/lib/selection.js";
import {
  ACCEPTED_STATUS,
  TASK_PATH,
  buildTaskPayload,
} from "../scripts/lib/task.js";

describe("selection", () => {
  it("picks the same item for the same seed and iteration", () => {
    const first = Array.from({ length: 20 }, (_, i) =>
      pickItemId(iterationRandom(42, i), 10),
    );
    const second = Array.from({ length: 20 }, (_, i) =>
      pickItemId(iterationRandom(42, i), 10),
    );

    assert.deepEqual(first, second);
  });

  it("matches the fixed golden sequence for seed 42 and datasetSize 10", () => {
    const ids = [0, 1, 2, 3, 4].map((iteration) =>
      pickItemId(iterationRandom(42, iteration), 10),
    );

    assert.deepEqual(ids, [3, 8, 5, 6, 2]);
  });

  it("keeps every chosen identifier inside [1..datasetSize]", () => {
    for (const size of [1, 5, 10, 100]) {
      for (let iteration = 0; iteration < 200; iteration++) {
        const id = pickItemId(iterationRandom(12345, iteration), size);
        assert.ok(
          Number.isInteger(id) && id >= 1 && id <= size,
          `id ${id} out of [1..${size}]`,
        );
      }
    }
    assert.equal(pickItemId(iterationRandom(99, 0), 1), 1);
  });

  it("mixes seed and iteration asymmetrically so (1, 2) and (2, 1) diverge", () => {
    const a = Array.from({ length: 5 }, (_, i) =>
      pickItemId(iterationRandom(1, 2 + i), 100),
    );
    const b = Array.from({ length: 5 }, (_, i) =>
      pickItemId(iterationRandom(2, 1 + i), 100),
    );

    assert.notDeepEqual(a, b);
  });

  it("rejects non-positive or non-integer datasetSize", () => {
    const rng = iterationRandom(1, 0);
    assert.throws(() => pickItemId(rng, 0), /positive integer/);
    assert.throws(() => pickItemId(rng, -5), /positive integer/);
    assert.throws(() => pickItemId(rng, 1.5), /positive integer/);
  });
});

describe("load helpers", () => {
  it("parses integer environment values and rejects invalid ones", () => {
    assert.equal(integer("DATASET_SIZE", { DATASET_SIZE: "10" }), 10);
    assert.throws(
      () => integer("DATASET_SIZE", { DATASET_SIZE: "abc" }),
      /must be an integer/,
    );
    assert.throws(
      () => integer("DATASET_SIZE", { DATASET_SIZE: "2.5" }),
      /must be an integer/,
    );
  });

  it("strips trailing slashes from TARGET_URL", () => {
    assert.equal(baseUrl("http://c-abc:8080/"), "http://c-abc:8080");
    assert.equal(baseUrl("http://c-abc:8080///"), "http://c-abc:8080");
    assert.equal(baseUrl("http://c-abc:8080"), "http://c-abc:8080");
    assert.throws(() => baseUrl(""), /TARGET_URL is required/);
  });

  it("builds constant-arrival-rate options from environment values", () => {
    const options = arrivalRateOptions({
      env: {
        REQUESTS_PER_SECOND: "10",
        VIRTUAL_USERS: "4",
        DURATION_SECONDS: "30",
      },
    });

    assert.equal(options.discardResponseBodies, true);
    assert.deepEqual(options.scenarios.load, {
      executor: "constant-arrival-rate",
      rate: 10,
      timeUnit: "1s",
      duration: "30s",
      preAllocatedVUs: 4,
      maxVUs: 4,
      gracefulStop: "5s",
    });
  });

  it("formats INFRACTURE_SUMMARY and preserves null for missing metrics", () => {
    const output = summary({
      metrics: {
        http_reqs: { values: { count: 42 } },
        http_req_failed: { values: { passes: 1 } },
        http_req_duration: { values: { avg: 12.5 } },
      },
    });

    assert.equal(
      output.stdout,
      'INFRACTURE_SUMMARY {"requests":42,"failedRequests":1,"droppedIterations":0,"averageLatencyMs":12.5,"p95LatencyMs":null}\n',
    );
  });

  it("includes per-operation breakdown and maps unused operations to zero requests with null latencies", () => {
    const output = summary(
      {
        metrics: {
          http_reqs: { values: { count: 10 } },
          http_req_failed: { values: { passes: 1 } },
          dropped_iterations: { values: { count: 0 } },
          http_req_duration: { values: { avg: 10.0, "p(95)": 20.0 } },
          op_read_failed: { values: { passes: 0, fails: 7 } },
          op_read_duration: { values: { avg: 6.5, "p(95)": 12.0 } },
          op_create_failed: { values: { passes: 1, fails: 2 } },
          op_create_duration: { values: { avg: 15.0, "p(95)": 25.0 } },
        },
      },
      CRUD_OPERATIONS,
    );

    const parsed = JSON.parse(
      output.stdout.replace(/^INFRACTURE_SUMMARY /, ""),
    );
    assert.deepEqual(parsed.operations, {
      read: {
        requests: 7,
        failedRequests: 0,
        averageLatencyMs: 6.5,
        p95LatencyMs: 12.0,
      },
      create: {
        requests: 3,
        failedRequests: 1,
        averageLatencyMs: 15.0,
        p95LatencyMs: 25.0,
      },
      update: {
        requests: 0,
        failedRequests: 0,
        averageLatencyMs: null,
        p95LatencyMs: null,
      },
    });
  });
});

describe("weighted crud helpers", () => {
  it("validates integer weights in [0..100] summing to 100", () => {
    assert.doesNotThrow(() =>
      validateWeights({ read: 60, create: 20, update: 20 }),
    );
    assert.doesNotThrow(() =>
      validateWeights({ read: 100, create: 0, update: 0 }),
    );
    assert.throws(
      () => validateWeights({ read: 50, create: 20, update: 20 }),
      /sum to 100/,
    );
    assert.throws(
      () => validateWeights({ read: -1, create: 51, update: 50 }),
      /between 0 and 100/,
    );
    assert.throws(
      () => validateWeights({ read: 50.5, create: 29.5, update: 20 }),
      /between 0 and 100/,
    );
  });

  it("maps uniform draws to read, create, and update according to weights", () => {
    const weights = { read: 60, create: 25, update: 15 };
    assert.equal(pickOperation(0.0, weights), "read");
    assert.equal(pickOperation(0.599, weights), "read");
    assert.equal(pickOperation(0.6, weights), "create");
    assert.equal(pickOperation(0.849, weights), "create");
    assert.equal(pickOperation(0.85, weights), "update");
    assert.equal(pickOperation(0.999, weights), "update");
    assert.equal(pickOperation(0.5, { read: 0, create: 100, update: 0 }), "create");
    assert.equal(pickOperation(0.0, { read: 0, create: 0, update: 100 }), "update");
  });

  it("retains at most MAX_RETAINED_IDS in FIFO order and ignores invalid ids", () => {
    const state = createState();
    assert.equal(retainId(state, 0), false);
    assert.equal(retainId(state, -3), false);
    assert.equal(retainId(state, 1.5), false);
    assert.equal(state.createdIds.length, 0);

    for (let id = 101; id <= 100 + MAX_RETAINED_IDS + 5; id++) {
      assert.equal(retainId(state, id), true);
    }
    assert.equal(state.createdIds.length, MAX_RETAINED_IDS);
    assert.equal(state.createdIds[0], 106);
    assert.equal(state.createdIds.at(-1), 100 + MAX_RETAINED_IDS + 5);
  });

  it("parses positive integer item ids from create responses", () => {
    assert.equal(parseCreatedId('{"id":101,"name":"x"}'), 101);
    assert.equal(parseCreatedId('{"id":0}'), null);
    assert.equal(parseCreatedId('{"id":"101"}'), null);
    assert.equal(parseCreatedId("not json"), null);
    assert.equal(parseCreatedId(""), null);
  });

  it("keeps operation and payload identical regardless of retained VU state (fixed draw order)", () => {
    const weights = { read: 40, create: 30, update: 30 };
    const emptyState = createState();
    const populatedState = createState();
    retainId(populatedState, 101);
    retainId(populatedState, 102);

    for (let iteration = 0; iteration < 60; iteration++) {
      const withoutHistory = planIteration({
        seed: 77,
        iteration,
        datasetSize: 10,
        weights,
        state: emptyState,
      });
      const withHistory = planIteration({
        seed: 77,
        iteration,
        datasetSize: 10,
        weights,
        state: populatedState,
      });

      assert.equal(withoutHistory.operation, withHistory.operation);
      assert.deepEqual(withoutHistory.payload, withHistory.payload);
      if (withoutHistory.payload !== null) {
        assert.ok(
          withoutHistory.payload.name.length >= 1 &&
            withoutHistory.payload.name.length <= 100,
        );
        assert.ok(
          Number.isInteger(withoutHistory.payload.quantity) &&
            withoutHistory.payload.quantity >= 0 &&
            withoutHistory.payload.quantity <= 1_000_000,
        );
      }
    }
  });

  it("mixes retained created ids and initial dataset ids for reads and updates", () => {
    const weights = { read: 50, create: 0, update: 50 };
    const state = createState();
    retainId(state, 101);
    retainId(state, 102);

    let reusedReads = 0;
    let initialReads = 0;
    let reusedUpdates = 0;
    let initialUpdates = 0;
    for (let iteration = 0; iteration < 200; iteration++) {
      const step = planIteration({
        seed: 42,
        iteration,
        datasetSize: 10,
        weights,
        state,
      });
      const isCreated = step.id === 101 || step.id === 102;
      const isInitial = step.id >= 1 && step.id <= 10;
      assert.ok(isCreated || isInitial, `unexpected id ${step.id}`);
      if (step.operation === "read") {
        if (isCreated) reusedReads++;
        else initialReads++;
      } else if (step.operation === "update") {
        if (isCreated) reusedUpdates++;
        else initialUpdates++;
      }
    }
    assert.ok(reusedReads > 0 && initialReads > 0);
    assert.ok(reusedUpdates > 0 && initialUpdates > 0);
  });
});

describe("task producer helpers", () => {
  it("pins the controlled /tasks route and 202 accepted status", () => {
    assert.equal(TASK_PATH, "/tasks");
    assert.equal(ACCEPTED_STATUS, 202);
  });

  it("builds reproducible sequential payloads starting at zero", () => {
    const first = [0, 1, 2, 3].map((iteration) => buildTaskPayload(iteration));
    const second = [0, 1, 2, 3].map((iteration) => buildTaskPayload(iteration));

    assert.deepEqual(first, second);
    assert.deepEqual(first, [
      { sequence: 0 },
      { sequence: 1 },
      { sequence: 2 },
      { sequence: 3 },
    ]);
  });

  it("rejects negative or non-integer iteration indices", () => {
    assert.throws(() => buildTaskPayload(-1), /non-negative integer/);
    assert.throws(() => buildTaskPayload(1.5), /non-negative integer/);
    assert.throws(() => buildTaskPayload(Number.NaN), /non-negative integer/);
    assert.throws(() => buildTaskPayload("0"), /non-negative integer/);
  });
});
