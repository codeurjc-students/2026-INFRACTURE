// CONSTANT_HTTP (ADR 0016): GET TARGET_URL at a fixed rate, with at most VIRTUAL_USERS requests in flight.
// The plan passes the target URL and numbers only; everything else is fixed here.
import http from "k6/http";
import { arrivalRateOptions, summary } from "./lib/load.js";

export const options = arrivalRateOptions();

// RANDOM_SEED is not used: every request is the same.
export default function () {
  http.get(__ENV.TARGET_URL, { timeout: "10s" });
}

export function handleSummary(data) {
  return summary(data);
}
