/** Seeded PRNG so every simulated game is reproducible from (seed, agents, ruleset). */
export type Rng = () => number;

/** mulberry32: small, fast, good enough for simulation. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derive an independent sub-seed (e.g. one stream for chance events, one per seat).
 * Separate streams mean one agent's choices never shift another agent's randomness or
 * the game's dice/deals, which keeps paired comparisons between variants clean.
 */
export function deriveSeed(seed: number, stream: number): number {
  let h = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(stream + 1, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 32-bit FNV-1a hash of a string (stable stream ids from names). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Named random streams under one seed: `get("")` is the seed's own stream, any other key
 * gets an independent stream derived from the seed and the key, created on first use.
 * The n-th number of a key's stream depends only on (seed, key, n).
 */
export function keyedStreams(seed: number): (key: string) => Rng {
  const streams = new Map<string, Rng>([["", makeRng(seed)]]);
  return (key) => {
    let r = streams.get(key);
    if (!r) streams.set(key, (r = makeRng(deriveSeed(seed, hashString(key)))));
    return r;
  };
}

export function pick<T>(rng: Rng, xs: readonly T[]): T {
  return xs[Math.floor(rng() * xs.length)];
}

export function shuffle<T>(rng: Rng, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}
