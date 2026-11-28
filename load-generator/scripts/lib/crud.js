// Pure helpers for WEIGHTED_CRUD (no k6/* imports so Node can unit-test them).
// Each VU keeps a bounded FIFO list of item ids it created and mixes reads/updates between those
// created ids and the initial seeded dataset (1..datasetSize).
import { iterationRandom } from "./selection.js";

export const MAX_RETAINED_IDS = 50;
export const CRUD_OPERATIONS = ["read", "create", "update"];

export function validateWeights(weights) {
  const { read, create, update } = weights ?? {};
  for (const [name, value] of [
    ["read", read],
    ["create", create],
    ["update", update],
  ]) {
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      throw new Error(`${name} weight must be an integer between 0 and 100`);
    }
  }
  const total = read + create + update;
  if (total !== 100) {
    throw new Error(`weights must sum to 100 (got ${total})`);
  }
}

export function pickOperation(draw, weights) {
  const bucket = Math.floor(draw * 100);
  if (bucket < weights.read) {
    return "read";
  }
  if (bucket < weights.read + weights.create) {
    return "create";
  }
  return "update";
}

export function createState(maxRetained = MAX_RETAINED_IDS) {
  if (!Number.isInteger(maxRetained) || maxRetained < 1) {
    throw new Error("maxRetained must be a positive integer");
  }
  return { createdIds: [], maxRetained };
}

export function retainId(state, id) {
  if (!Number.isInteger(id) || id < 1) {
    return false;
  }
  if (state.createdIds.length >= state.maxRetained) {
    state.createdIds.shift();
  }
  state.createdIds.push(id);
  return true;
}

export function parseCreatedId(body) {
  if (typeof body !== "string" || body.length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(body);
    return Number.isInteger(parsed?.id) && parsed.id > 0 ? parsed.id : null;
  } catch {
    return null;
  }
}

// Always draws the same 5 values in order (op -> coin -> index -> name -> quantity) regardless of
// VU state so payloads and operation choice depend solely on (seed, iteration).
export function planIteration({ seed, iteration, datasetSize, weights, state }) {
  if (!Number.isInteger(datasetSize) || datasetSize < 1) {
    throw new Error("datasetSize must be a positive integer");
  }
  const random = iterationRandom(seed, iteration);
  const opDraw = random();
  const reuseDraw = random();
  const idDraw = random();
  const nameDraw = random();
  const quantityDraw = random();

  const operation = pickOperation(opDraw, weights);
  const nameSuffix = Math.floor(nameDraw * 1_000_000).toString(36);
  const payload = {
    name: `wl-${seed}-${iteration}-${nameSuffix}`,
    quantity: Math.floor(quantityDraw * 1001),
  };

  if (operation === "create") {
    return { operation, id: null, payload };
  }

  const retained = state?.createdIds ?? [];
  const id =
    retained.length > 0 && reuseDraw < 0.5
      ? retained[Math.floor(idDraw * retained.length)]
      : 1 + Math.floor(idDraw * datasetSize);

  return {
    operation,
    id,
    payload: operation === "update" ? payload : null,
  };
}
