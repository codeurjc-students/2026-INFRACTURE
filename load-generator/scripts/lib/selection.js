// Deterministic per-iteration PRNG (mulberry32) seeded from (RANDOM_SEED, iterationInTest).
// Asymmetric mixing keeps (seed=1, iteration=2) distinct from (seed=2, iteration=1) and returns a
// generator function so multi-draw profiles (such as WEIGHTED_CRUD) reuse the same seam.
export function iterationRandom(seed, iteration) {
  let state = (seed ^ Math.imul(iteration + 1, 0x9e3779b1)) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Picks an item identifier in [1..datasetSize] using the iteration's generator.
export function pickItemId(random, datasetSize) {
  if (!Number.isInteger(datasetSize) || datasetSize < 1) {
    throw new Error("datasetSize must be a positive integer");
  }
  return 1 + Math.floor(random() * datasetSize);
}
