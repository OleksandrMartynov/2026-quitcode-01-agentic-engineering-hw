/**
 * Deterministic PRNG (mulberry32). The checks use it so every random game is
 * reproducible from its seed, and the puzzle generator so every player gets
 * the same puzzles.
 */
export const seededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const pick = <T,>(items: readonly T[], random: () => number): T =>
  items[Math.floor(random() * items.length)];
