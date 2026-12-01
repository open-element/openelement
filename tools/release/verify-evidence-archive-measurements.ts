/**
 * Raw-measurement verification: the benchmark set constants, the sha256 manifest parser, sample statistics (min/median/max/IQR/geomean), the JFB raw-result recomputation rules and the archive-claims parser. Pure functions over recorded numbers, no I/O beyond the caller's strings.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const ALPHA15_EVIDENCE_COMMIT = 'e655a0bab6f1396f4ed1a10208794e51e592b0ce';
export const ALPHA15_EVIDENCE_DIR = 'docs/release/evidence/alpha15';
export const readGit = promisify(execFile);

/** CPU/JS benchmarks in the archived aggregate.py contract. */
export const CPU_BENCHMARKS = [
  '01_run1k',
  '02_replace1k',
  '03_update10th1k_x16',
  '04_select1k',
  '05_swap1k',
  '06_remove-one-1k',
  '07_create10k',
  '08_create1k-after1k_x2',
  '09_clear1k_x8',
] as const;
export const MEMORY_BENCHMARKS = [
  '21_ready-memory',
  '22_run-memory',
  '25_run-clear-memory',
] as const;
export const SIZE_BENCHMARKS = [
  '41_size-uncompressed',
  '42_size-compressed',
  '43_first-paint',
] as const;

export interface Sha256Entry {
  hash: string;
  path: string;
}

/** Parse a `shasum -a 256` manifest (hash, two spaces, path). */
export function parseSha256Manifest(text: string): Sha256Entry[] {
  const entries: Sha256Entry[] = [];
  for (const line of text.split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trimEnd());
    if (match) entries.push({ hash: match[1]!, path: match[2]! });
  }
  return entries;
}

export interface Describe {
  n: number;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
  geomean: number;
  min: number;
  max: number;
}

/** The archived aggregate.py `describe()`, reimplemented exactly. */
export function describeSamples(samples: readonly number[]): Describe {
  const sorted = [...samples].sort((a, b) => a - b);
  const quantile = (p: number): number => {
    if (sorted.length === 1) return sorted[0]!;
    const h = (sorted.length - 1) * p;
    const lo = Math.floor(h);
    const hi = Math.ceil(h);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (h - lo);
  };
  const median =
    sorted.length % 2 === 0
      ? (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2
      : sorted[(sorted.length - 1) / 2]!;
  const positive = sorted.filter((value) => value > 0);
  const geomean =
    positive.length === 0
      ? Number.NaN
      : Math.exp(positive.reduce((sum, value) => sum + Math.log(value), 0) / positive.length);
  return {
    n: sorted.length,
    median,
    q1: quantile(0.25),
    q3: quantile(0.75),
    iqr: quantile(0.75) - quantile(0.25),
    geomean,
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
  };
}

function ratio(b: number, a: number): number {
  return a === 0 ? Number.NaN : b / a;
}

function geomean(values: readonly number[]): number {
  const positive = values.filter((value) => value > 0);
  if (positive.length === 0) return Number.NaN;
  return Math.exp(positive.reduce((sum, value) => sum + Math.log(value), 0) / positive.length);
}

export interface JfbBenchmarkSummary {
  A: Describe;
  B: Describe;
  ratioMedian: number;
  ratioGeomean: number;
}

export interface JfbRecompute {
  summary: Record<string, JfbBenchmarkSummary>;
  cpuGeomeanRatios: Record<string, number>;
  thresholdFlags: string[];
}

export interface JfbRawResult {
  framework: string;
  benchmark: string;
  values: Record<string, { values?: number[] }>;
}

/** Recompute the archived metrics.json from the raw per-invocation JSON. */
export function recomputeJfb(
  rounds: readonly { round: number; armA: JfbRawResult[]; armB: JfbRawResult[] }[],
): JfbRecompute {
  const pooled = new Map<string, number[]>();
  const key = (arm: 'A' | 'B', benchmark: string, channel: string): string =>
    `${arm}|${benchmark}|${channel}`;
  for (const round of rounds) {
    for (const [arm, files] of [
      ['A', round.armA],
      ['B', round.armB],
    ] as const) {
      for (const file of files) {
        for (const [channel, data] of Object.entries(file.values)) {
          const entry = key(arm, file.benchmark, channel);
          const values = pooled.get(entry) ?? [];
          values.push(...(data.values ?? []));
          pooled.set(entry, values);
        }
      }
    }
  }
  const summary: Record<string, JfbBenchmarkSummary> = {};
  const channelsFor = (benchmark: string): string[] =>
    (CPU_BENCHMARKS as readonly string[]).includes(benchmark) ? ['total', 'script'] : ['DEFAULT'];
  for (const benchmark of [...CPU_BENCHMARKS, ...MEMORY_BENCHMARKS, ...SIZE_BENCHMARKS]) {
    for (const channel of channelsFor(benchmark)) {
      const a = pooled.get(key('A', benchmark, channel));
      const b = pooled.get(key('B', benchmark, channel));
      if (!a || !b) continue;
      const describeA = describeSamples(a);
      const describeB = describeSamples(b);
      summary[`${benchmark}:${channel}`] = {
        A: describeA,
        B: describeB,
        ratioMedian: ratio(describeB.median, describeA.median),
        ratioGeomean: ratio(describeB.geomean, describeA.geomean),
      };
    }
  }
  const cpuGeomeanRatios: Record<string, number> = {};
  for (const channel of ['total', 'script']) {
    for (const basis of ['median', 'geomean'] as const) {
      const aValues = CPU_BENCHMARKS.map(
        (benchmark) => summary[`${benchmark}:${channel}`]?.A[basis] ?? Number.NaN,
      );
      const bValues = CPU_BENCHMARKS.map(
        (benchmark) => summary[`${benchmark}:${channel}`]?.B[basis] ?? Number.NaN,
      );
      cpuGeomeanRatios[`${channel}:${basis}`] = ratio(geomean(bValues), geomean(aValues));
    }
  }
  const thresholdFlags: string[] = [];
  for (const channel of ['total', 'script']) {
    const value = cpuGeomeanRatios[`${channel}:median`]!;
    if (Math.abs(value - 1) > 0.05) {
      thresholdFlags.push(
        `CPU geometric mean (${channel}, per-benchmark medians): ${value.toFixed(4)} exceeds the 5% threshold`,
      );
    }
  }
  for (const [name, entry] of Object.entries(summary)) {
    if (name.startsWith('4')) continue;
    if (Math.abs(entry.ratioMedian - 1) > 0.1) {
      thresholdFlags.push(
        `${name}: B/A median ${entry.ratioMedian.toFixed(4)} exceeds the 10% threshold`,
      );
    }
  }
  return { summary, cpuGeomeanRatios, thresholdFlags };
}

export function closeEnough(actual: number, expected: number, tolerance = 1e-9): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  return Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected));
}

/** The documented ratios this verifier holds the raw package to. */
export function parseJfbDocRatios(markdown: string): Record<string, number> {
  const claims: Record<string, number> = {};
  for (const line of markdown.split('\n')) {
    const cpu =
      /^\|\s*(total|script)\s*\|\s*per-benchmark (median|geo-mean)\s*\|[^|]*\|[^|]*\|\s*\**([\d.]+)/.exec(
        line,
      );
    if (cpu) claims[`${cpu[1]}:${cpu[2] === 'median' ? 'median' : 'geomean'}`] = Number(cpu[3]);
    const size =
      /^\|\s*(41_size-uncompressed|42_size-compressed|43_first-paint)\s*\|[^|]*\|[^|]*\|\s*\**([\d.]+)/.exec(
        line,
      );
    if (size) claims[size[1]!] = Number(size[2]);
  }
  return claims;
}

export interface ArchiveClaims {
  bytes: number | null;
  sha256: string | null;
  members: number | null;
  manifestEntries: number | null;
}

/** The numbers the tracked README pins for the archive. */
export function parseArchiveClaims(readme: string): ArchiveClaims {
  const bytes = /([\d,]+) bytes/.exec(readme);
  const sha256 = /sha256\s+`([0-9a-f]{64})`/.exec(readme);
  const members = /(\d+)\s+members/.exec(readme);
  const entries = /\((\d+)\s+entries\)/.exec(readme);
  return {
    bytes: bytes ? Number(bytes[1]!.replace(/,/g, '')) : null,
    sha256: sha256 ? sha256[1]! : null,
    members: members ? Number(members[1]) : null,
    manifestEntries: entries ? Number(entries[1]) : null,
  };
}
