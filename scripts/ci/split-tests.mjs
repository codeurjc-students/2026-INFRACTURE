#!/usr/bin/env node
// Writes the experiment tests that one CI machine runs, for playwright --test-list.
// Usage: split-tests.mjs <machine>/<machines> <output file>
// Playwright's own --shard gives every machine the same number of tests, and one of them got the slowest three.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../../frontend/", import.meta.url));
// Seconds on a CI machine. They only balance the machines: a test that is not here still runs.
const seconds = JSON.parse(
  readFileSync(`${frontend}test/execution/durations.json`, "utf8"),
);

function list(...options) {
  return execFileSync(
    "npx",
    ["playwright", "test", "--config", "playwright.execution.config.ts", "--reporter=list", "--list", ...options],
    { cwd: frontend, encoding: "utf8" },
  )
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("["));
}

const [machine, machines] = (process.argv[2] ?? "").split("/").map(Number);
const output = process.argv[3];
if (!(machine >= 1 && machine <= machines) || !output) {
  console.error("Usage: split-tests.mjs <machine>/<machines> <output file>");
  process.exit(2);
}

const known = Object.values(seconds).sort((a, b) => a - b);
const typical = known[Math.floor(known.length / 2)];
const tests = list()
  .map((line) => ({
    line,
    seconds: seconds[line.split(" › ").slice(2).join(" › ")] ?? typical,
  }))
  .sort((a, b) => b.seconds - a.seconds || a.line.localeCompare(b.line));

// The longest test left always goes to the machine with the least work.
const loads = Array.from({ length: machines }, () => ({ seconds: 0, lines: [] }));
for (const test of tests) {
  const free = loads.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  free.seconds += test.seconds;
  free.lines.push(test.line);
}

const { lines, seconds: total } = loads[machine - 1];
writeFileSync(output, `${lines.join("\n")}\n`);

// Playwright passes without running anything when the list matches no test.
const matched = list("--test-list", output);
if (lines.length === 0 || matched.length !== lines.length) {
  console.error(`Expected ${lines.length} tests on this machine, but Playwright found ${matched.length}.`);
  process.exit(1);
}
console.log(`Machine ${machine}/${machines}: ${lines.length} of ${tests.length} tests, about ${total} s`);
console.log(lines.join("\n"));
