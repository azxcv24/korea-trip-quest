// Python-compatible numeric helpers. The engine was ported from Python; matching its rounding keeps
// results (fares, distances, minutes) identical to the original implementation.

/** Python's round(): halves go to the even neighbour. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** math.radians */
export const radians = (deg: number): number => deg * (Math.PI / 180);

/** Python's `a % b` for numbers (result has the sign of b). */
export const pyMod = (a: number, b: number): number => ((a % b) + b) % b;

/** Python's `str.removesuffix` */
export const removeSuffix = (s: string, suffix: string): string =>
  suffix && s.endsWith(suffix) ? s.slice(0, -suffix.length) : s;

export function* pairwise<T>(items: readonly T[]): Generator<[T, T]> {
  for (let i = 0; i + 1 < items.length; i++) yield [items[i], items[i + 1]];
}

export function* combinations<T>(items: readonly T[]): Generator<[T, T]> {
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) yield [items[i], items[j]];
}

/** Order-preserving de-duplication (Python's `list(dict.fromkeys(xs))`). */
export const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];
