import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  arrivalRateOptions,
  baseUrl,
  integer,
  summary,
} from "../scripts/lib/load.js";
import { iterationRandom, pickItemId } from "../scripts/lib/selection.js";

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
});
