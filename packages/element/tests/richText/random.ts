/** Small seeded PRNG (mulberry32) so fuzz failures are reproducible. */
export const createRandom = (seed: number) => {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) =>
    min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  return { next, int, pick };
};

export type Random = ReturnType<typeof createRandom>;

/** offsets that never split a surrogate pair */
export const codePointBoundaries = (text: string): number[] => {
  const boundaries = [0];
  let offset = 0;
  for (const char of text) {
    offset += char.length;
    boundaries.push(offset);
  }
  return boundaries;
};
