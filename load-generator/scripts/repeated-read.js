// REPEATED_READ: GET /items/{id} over a bounded set 1..DATASET_SIZE chosen reproducibly from RANDOM_SEED.
import http from "k6/http";
import exec from "k6/execution";
import { arrivalRateOptions, baseUrl, integer, summary } from "./lib/load.js";
import { iterationRandom, pickItemId } from "./lib/selection.js";

const target = baseUrl();
const datasetSize = integer("DATASET_SIZE");
const seed = integer("RANDOM_SEED");

// Only 200 OK counts as a successful read; 404 or any other status counts as a failure.
http.setResponseCallback(http.expectedStatuses(200));

export const options = arrivalRateOptions();

export default function () {
  const random = iterationRandom(seed, exec.scenario.iterationInTest);
  const id = pickItemId(random, datasetSize);
  http.get(`${target}/items/${id}`, {
    timeout: "10s",
    tags: { name: "GET /items/{id}" },
  });
}

export function handleSummary(data) {
  return summary(data);
}
