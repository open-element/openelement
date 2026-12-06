/**
 * Deterministic, zero-dependency property-based test runner with greedy shrinking.
 *
 * Uses `mulberry32` seeded PRNG so every run is 100% reproducible from `(seed, run)`
 * with zero lockfile additions (`fast-check` is intentionally absent).
 */

export const DEFAULT_PROPERTY_SEED = 0x0e19_a1fa;

export interface Rng {
  next(): number;
  nextUint32(): number;
  int(min: number, max: number): number;
  bool(trueProbability?: number): boolean;
  pick<T>(items: readonly T[]): T;
  array<T>(gen: (rng: Rng, index: number) => T, minLen: number, maxLen: number): T[];
  ascii(maxLen: number, minLen?: number): string;
  unicodeWithEdgeCases(maxLen: number, minLen?: number): string;
}

const EDGE_CHUNKS: readonly string[] =
  '-->\x01<!--\x01--!>\x01</script>\x01<script>\x01&\x01"\x01\'\x01<\x01>\x01\u0000\x01\ufeff\x01\u2028\x01\u2029\x01🚀\x01🧪\x01e\u0301\x01é\x01中\x01*/\x01/*'.split(
    '\x01',
  );

export function mulberry32(seed: number = DEFAULT_PROPERTY_SEED): Rng {
  let state = seed >>> 0;
  const nextUint32 = (): number => {
    state = (state + 0x6d2b_79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = (): number => nextUint32() / 4_294_967_296;
  const int = (min: number, max: number): number => {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) throw new RangeError(`invalid int range [${min}, ${max}]`);
    return lo + Math.floor(next() * (hi - lo + 1));
  };
  const bool = (trueProbability = 0.5): boolean => next() < trueProbability;
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new RangeError('cannot pick from an empty list');
    return items[int(0, items.length - 1)]!;
  };
  const array = <T>(gen: (rng: Rng, index: number) => T, minLen: number, maxLen: number): T[] => {
    const out: T[] = [];
    for (let i = 0, len = int(minLen, maxLen); i < len; i += 1) out.push(gen(rng, i));
    return out;
  };
  const ascii = (maxLen: number, minLen = 0): string => {
    let out = '';
    for (let i = 0, len = int(minLen, maxLen); i < len; i += 1)
      out += String.fromCharCode(int(32, 126));
    return out;
  };
  const unicodeWithEdgeCases = (maxLen: number, minLen = 0): string => {
    const target = int(minLen, maxLen);
    let out = '';
    while (out.length < target)
      out += bool(0.45) ? pick(EDGE_CHUNKS) : String.fromCharCode(int(32, 126));
    return Array.from(out).slice(0, target).join('');
  };
  const rng: Rng = { next, nextUint32, int, bool, pick, array, ascii, unicodeWithEdgeCases };
  return rng;
}

export function* shrinkInt(value: number): Iterable<number> {
  if (!Number.isInteger(value) || value === 0) return;
  yield 0;
  for (let delta = Math.abs(value); delta > 1;) {
    delta = Math.floor(delta / 2);
    const candidate = value > 0 ? value - delta : value + delta;
    if (candidate !== 0 && candidate !== value) yield candidate;
  }
}

export function* shrinkArray<T>(
  items: readonly T[],
  shrinkItem?: (item: T) => Iterable<T>,
): Iterable<T[]> {
  if (items.length === 0) return;
  yield [];
  for (let chunk = Math.floor(items.length / 2); chunk >= 1; chunk = Math.floor(chunk / 2)) {
    for (let start = 0; start + chunk <= items.length; start += chunk) {
      yield [...items.slice(0, start), ...items.slice(start + chunk)];
    }
  }
  if (!shrinkItem) return;
  for (let i = 0; i < items.length; i += 1) {
    for (const next of shrinkItem(items[i]!)) {
      yield [...items.slice(0, i), next, ...items.slice(i + 1)];
    }
  }
}

export function* shrinkString(value: string): Iterable<string> {
  if (value.length === 0) return;
  for (const shrunk of shrinkArray(Array.from(value), (ch) => (ch === 'a' ? [] : ['a']))) {
    const joined = shrunk.join('');
    if (joined !== value) yield joined;
  }
}

export function* shrinkTuple<T extends readonly unknown[]>(
  tuple: T,
  shrinkers: { readonly [K in keyof T]?: (value: T[K]) => Iterable<T[K]> },
): Iterable<T> {
  for (let i = 0; i < tuple.length; i += 1) {
    const shrinker = shrinkers[i];
    if (!shrinker) continue;
    for (const next of shrinker(tuple[i])) {
      const copy = [...tuple] as unknown as T;
      (copy as unknown[])[i] = next;
      yield copy;
    }
  }
}

function formatSafe(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (_k, v: unknown) => {
      if (Object.is(v, -0)) return '-0';
      if (typeof v === 'bigint' || typeof v === 'symbol') return String(v);
      if (typeof v === 'function') return `[Function ${v.name || 'anonymous'}]`;
      if (v instanceof URL) return `URL(${v.href})`;
      if (v !== null && typeof v === 'object') {
        if (seen.has(v)) return '[Circular]';
        seen.add(v);
      }
      return v;
    });
  } catch {
    return String(value);
  }
}

export interface PropertyOptions<T> {
  readonly name: string;
  readonly seed?: number;
  readonly runs?: number;
  readonly maxShrinks?: number;
  readonly generate: (rng: Rng, run: number) => T;
  readonly shrink?: (value: T) => Iterable<T>;
  readonly check: (value: T) => void;
}

export function assertProperty<T>(options: PropertyOptions<T>): void {
  const seed = (options.seed ?? DEFAULT_PROPERTY_SEED) >>> 0;
  const runs = options.runs ?? 120;
  const maxShrinks = options.maxShrinks ?? 200;
  const rng = mulberry32(seed);
  for (let run = 0; run < runs; run += 1) {
    const sample = options.generate(rng, run);
    try {
      options.check(sample);
    } catch (initialError) {
      let minimal = sample;
      let minimalError = initialError;
      let steps = 0;
      while (options.shrink !== undefined && steps < maxShrinks) {
        let progressed = false;
        for (const candidate of options.shrink(minimal)) {
          try {
            options.check(candidate);
          } catch (candidateError) {
            minimal = candidate;
            minimalError = candidateError;
            steps += 1;
            progressed = true;
            break;
          }
        }
        if (!progressed) break;
      }
      const detail = minimalError instanceof Error ? minimalError.message : String(minimalError);
      throw new Error(
        `[property "${options.name}"] failed at run ${run}/${runs} (seed=0x${seed.toString(16)}, shrinks=${steps})\n` +
          `  counterexample: ${formatSafe(minimal)}\n` +
          `  original:       ${formatSafe(sample)}\n` +
          `  error:          ${detail}`,
        { cause: minimalError },
      );
    }
  }
}
