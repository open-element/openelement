/**
 * file-size-policy.ts — the file-size policy vocabulary and the committed
 * grandfather ledger's schema, parser and provenance validation.
 *
 * This module is the data half of the file-size guard; `check-file-size.ts` is
 * the enforcing CLI (tree discovery, evaluation, report and gate summary). The
 * split is by responsibility, not by line count: the policy constants, the path
 * classification, the ledger types and the parser/validator are one unit, and
 * the evaluator consumes them.
 *
 * The ledger records the files that were already above their category ceiling
 * at adoption. It carries two provenance groups, and they are not
 * interchangeable:
 *
 * - `inventory` is the Alpha18 lead's 95-file handwritten CODE inventory
 *   measured at the uniform 800-line inspection line (documentation pages were
 *   never in that census);
 * - `adoptionBand` records the files that were already above their category
 *   ceiling at adoption but outside that census — below the inventory line, or
 *   documentation pages the code census did not measure (three docs pages are
 *   at/above the 800-line line, so "below 800" would be wrong).
 *
 * The group definitions are structural claims and are validated here
 * (`validateGroupProvenance`): inventory entries are at or above the inventory
 * line and code-only; band entries are strictly above their category ceiling.
 * The adoption commit and the clean-checkout scan count are recorded
 * provenance, not live invariants — the count is the classified-file census of
 * a clean checkout of `adoptionCommit` (`git ls-files --cached --others
 * --exclude-standard` through this module's classifier, minus the generated
 * prefixes; the checker post-dates the adoption commit, so it cannot literally
 * be run there), and the tree grows as files are added, so the live scan is
 * never compared to it.
 *
 * Fail closed: an unreadable or malformed baseline refuses the scan.
 */
import { readFile } from 'node:fs/promises';

export const BASELINE_PATH = 'tools/repo/file-size-baseline.json';

/** The governing prose; the baseline names it so a second policy cannot appear. */
export const POLICY_PATH = 'docs/architecture/file-size-policy.md';

/**
 * The ceilings, one per scanned category. These are policy constants: changing
 * one is a reviewed change to the policy document, the baseline's adoption
 * notes and this table together.
 */
export const THRESHOLDS: Readonly<Record<FileCategory, number>> = {
  source: 600,
  test: 1000,
  docs: 500,
};

export type FileCategory = 'source' | 'test' | 'docs';

/** Code extensions the source/test ceilings apply to. */
const CODE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** The two shared test-naming spellings: vitest files and the browser suite. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

export interface BaselineEntry {
  path: string;
  /** The recorded ceiling: the file may not grow past this many lines. */
  lines: number;
}

export interface HistoricalRecord {
  path: string;
  /** Recorded size; an append-only record may not grow past it. */
  lines: number;
  /** Why this record is exempt from the category ceiling (governance reason). */
  reason: string;
}

export interface BaselineGroup {
  /** Why this group exists, in prose a reviewer can check. */
  reason: string;
  files: BaselineEntry[];
}

export interface GeneratedExemption {
  /** Repository path prefix, matched literally. */
  prefix: string;
  /** Why the files under this prefix are generated artifacts, not handwritten. */
  reason: string;
}

export interface FileSizeBaseline {
  version: number;
  policy: string;
  /** The integration commit the snapshot is (re-)anchored to (provenance only). */
  adoptionCommit: string;
  /** The lead inventory's uniform inspection line (provenance only). */
  inventoryLine: number;
  /**
   * Files the checker scans on a clean checkout of `adoptionCommit`: the
   * classified-file census (`git ls-files --cached --others
   * --exclude-standard` through the policy classifier, minus the generated
   * prefixes). Recorded provenance only: it is not compared to the live scan
   * because the tree grows, and the checker does not exist at the early
   * adoption commits, so the census is the reproducible measurement.
   */
  scannedFiles: number;
  /** Why the ledger exists and how it may change. */
  reason: string;
  generated: GeneratedExemption[];
  inventory: BaselineGroup;
  adoptionBand: BaselineGroup;
  /**
   * Append-only historical records (ADR decision records) exempt from the
   * category ceiling: their text may be amended but never rewritten or
   * relocated wholesale, so they cannot be split like mutable pages. They are
   * still ratcheted: a record may not grow past its recorded size.
   */
  historicalRecords: HistoricalRecord[];
}

export interface LedgerEntry extends BaselineEntry {
  group: 'inventory' | 'adoptionBand';
}

export function countLines(text: string): number {
  if (text.length === 0) return 0;
  let newlines = 0;
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) newlines++;
  }
  return text.endsWith('\n') ? newlines : newlines + 1;
}

function isTestPath(path: string): boolean {
  if (TEST_FILE.test(path)) return true;
  const segments = path.split('/');
  return segments[0] === 'tests' || segments.includes('__tests__');
}

function isSourcePath(path: string): boolean {
  if (/^packages\/[^/]+\/src\//.test(path)) return true;
  return path.startsWith('apps/') || path.startsWith('tools/') || path.startsWith('www/tools/');
}

/**
 * The category a repository path falls under, or undefined when the policy
 * does not cover it. Category order is deliberate: docs first (a docs page is
 * never code), then the test spellings (a test under `tools/` gets the test
 * ceiling, not the source one), then the source roots.
 */
export function classifyPath(path: string): FileCategory | undefined {
  if (path.startsWith('docs/') && path.endsWith('.md')) return 'docs';
  if (!CODE_EXTENSION.test(path)) return undefined;
  if (isTestPath(path)) return 'test';
  if (isSourcePath(path)) return 'source';
  return undefined;
}

/** True when the path is an artifact the baseline declares generated. */
export function isGeneratedPath(path: string, generated: readonly GeneratedExemption[]): boolean {
  return generated.some((exemption) => path.startsWith(exemption.prefix));
}

/**
 * The scanned subset of a repository listing: files the policy covers, minus
 * the declared generated artifacts. Kept pure so the tests can pin the scan
 * surface without a checkout.
 */
export function selectScannedPaths(
  paths: readonly string[],
  generated: readonly GeneratedExemption[],
): string[] {
  const selected: string[] = [];
  for (const path of paths) {
    if (classifyPath(path) === undefined) continue;
    if (isGeneratedPath(path, generated)) continue;
    selected.push(path);
  }
  return selected.sort();
}

// ─── Baseline parsing ────────────────────────────────────────────────

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`file-size: baseline ${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringField(source: Record<string, unknown>, key: string, what: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`file-size: baseline ${what}.${key} must be a non-empty string`);
  }
  return value;
}

function positiveIntField(source: Record<string, unknown>, key: string, what: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`file-size: baseline ${what}.${key} must be a positive integer`);
  }
  return value;
}

function parseEntries(value: unknown, what: string, seen: Map<string, string>): BaselineEntry[] {
  // An empty group is a valid state: the ledger is a debt register, and paying
  // every entry off (every file split back under its ceiling) is the goal, not
  // a corrupted baseline. A non-array still fails closed.
  if (!Array.isArray(value)) {
    throw new Error(`file-size: baseline ${what}.files must be an array`);
  }
  const entries: BaselineEntry[] = [];
  for (const [index, raw] of value.entries()) {
    const entry = record(raw, `${what}.files[${index}]`);
    const path = stringField(entry, 'path', `${what}.files[${index}]`);
    if (path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error(
        `file-size: baseline ${what}.files[${index}].path must be repository-relative`,
      );
    }
    const previous = seen.get(path);
    if (previous !== undefined) {
      throw new Error(`file-size: baseline lists ${path} twice (${previous} and ${what})`);
    }
    seen.set(path, what);
    if (classifyPath(path) === undefined) {
      throw new Error(
        `file-size: baseline ${what} entry ${path} is outside the scanned policy categories`,
      );
    }
    entries.push({ path, lines: positiveIntField(entry, 'lines', `${what}.files[${index}]`) });
  }
  return entries;
}

function parseGroup(value: unknown, what: string, seen: Map<string, string>): BaselineGroup {
  const group = record(value, what);
  const reason = stringField(group, 'reason', what);
  return { reason, files: parseEntries(group['files'], what, seen) };
}

/**
 * Parse and validate the committed baseline. Every malformed shape fails
 * closed with the field named; a valid baseline is the only way the scan runs.
 */
function parseHistoricalRecords(value: unknown, seen: Map<string, string>): HistoricalRecord[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error('file-size: baseline historicalRecords must be an array');
  }
  return value.map((raw, index) => {
    const entry = record(raw, `historicalRecords[${index}]`);
    const path = stringField(entry, 'path', `historicalRecords[${index}]`);
    if (seen.has(path)) {
      throw new Error(
        `file-size: baseline path ${path} appears in both ${seen.get(path)} and historicalRecords`,
      );
    }
    seen.set(path, 'historicalRecords');
    if (classifyPath(path) !== 'docs') {
      throw new Error(
        `file-size: historicalRecords entry ${path} is not a documentation page — the exemption ` +
          'covers append-only ADR records only',
      );
    }
    return {
      path,
      lines: positiveIntField(entry, 'lines', `historicalRecords[${index}]`),
      reason: stringField(entry, 'reason', `historicalRecords[${index}]`),
    };
  });
}

export function parseBaseline(text: string): FileSizeBaseline {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('file-size: baseline is not valid JSON');
  }
  const baseline = record(raw, 'root');
  if (baseline['version'] !== 1) {
    throw new Error("file-size: baseline version must be 1 (the writer's current schema)");
  }
  const policy = stringField(baseline, 'policy', 'root');
  if (policy !== POLICY_PATH) {
    throw new Error(
      `file-size: baseline policy must name the governing document (${POLICY_PATH}), got ${JSON.stringify(policy)}`,
    );
  }
  const adoptionCommit = stringField(baseline, 'adoptionCommit', 'root');
  if (!/^[0-9a-f]{40}$/.test(adoptionCommit)) {
    throw new Error('file-size: baseline adoptionCommit must be a 40-character commit hash');
  }
  const generatedRaw = baseline['generated'];
  if (!Array.isArray(generatedRaw)) {
    throw new Error('file-size: baseline generated must be an array');
  }
  const generated: GeneratedExemption[] = generatedRaw.map((entry, index) => {
    const exemption = record(entry, `generated[${index}]`);
    return {
      prefix: stringField(exemption, 'prefix', `generated[${index}]`),
      reason: stringField(exemption, 'reason', `generated[${index}]`),
    };
  });
  for (const exemption of generated) {
    if (generated.filter((other) => other.prefix === exemption.prefix).length > 1) {
      throw new Error(
        `file-size: baseline declares the generated prefix ${exemption.prefix} twice`,
      );
    }
  }
  const seen = new Map<string, string>();
  const inventoryLine = positiveIntField(baseline, 'inventoryLine', 'root');
  const scannedFiles = positiveIntField(baseline, 'scannedFiles', 'root');
  const inventory = parseGroup(baseline['inventory'], 'inventory', seen);
  const adoptionBand = parseGroup(baseline['adoptionBand'], 'adoptionBand', seen);
  validateGroupProvenance(inventory, adoptionBand, inventoryLine);
  const historicalRecords = parseHistoricalRecords(baseline['historicalRecords'], seen);
  return {
    version: 1,
    policy,
    adoptionCommit,
    inventoryLine,
    scannedFiles,
    reason: stringField(baseline, 'reason', 'root'),
    generated,
    inventory,
    adoptionBand,
    historicalRecords,
  };
}

/**
 * The two groups are structural claims, not free-form notes, and the checker
 * enforces them:
 *
 * - `inventory` is a CODE census at the uniform inspection line: every recorded
 *   size is at or above that line, and no entry is a documentation page (the
 *   code-only census never measured docs);
 * - `adoptionBand` is "already above its category ceiling at adoption" for
 *   everything the census did not cover: every recorded size is strictly above
 *   the category ceiling. Below the inventory line OR a docs page above 500 is
 *   what makes an entry land here; the docs pages at/above the 800-line line
 *   are exactly the case the word "below" used to get wrong.
 *
 * The adoption commit and `scannedFiles` are NOT checked against the live tree:
 * see the schema note on `scannedFiles`.
 */
function validateGroupProvenance(
  inventory: BaselineGroup,
  adoptionBand: BaselineGroup,
  inventoryLine: number,
): void {
  for (const entry of inventory.files) {
    if (entry.lines < inventoryLine) {
      throw new Error(
        `file-size: baseline inventory entry ${entry.path} records ${entry.lines} lines, below ` +
          `the ${inventoryLine}-line inventory inspection line — the inventory group is the ` +
          `code-only >=${inventoryLine}-line census`,
      );
    }
    if (classifyPath(entry.path) === 'docs') {
      throw new Error(
        `file-size: baseline inventory entry ${entry.path} is a documentation page — the ` +
          'inventory is a code-only census; documentation pages the census did not measure ' +
          'belong to the adoptionBand group',
      );
    }
  }
  for (const entry of adoptionBand.files) {
    const category = classifyPath(entry.path);
    if (category === undefined) continue;
    const ceiling = THRESHOLDS[category];
    if (entry.lines <= ceiling) {
      throw new Error(
        `file-size: baseline adoptionBand entry ${entry.path} records ${entry.lines} lines, at ` +
          `or below the ${category} ceiling (${ceiling}) — the band is files already ABOVE their ` +
          'category ceiling at adoption',
      );
    }
  }
}

/** Read and parse the committed baseline; a missing file refuses the scan. */
export async function readBaseline(baselinePath: string): Promise<FileSizeBaseline> {
  let text: string;
  try {
    text = await readFile(baselinePath, 'utf8');
  } catch (error) {
    throw new Error(
      `file-size: the committed baseline ${baselinePath} is missing (${(error as Error).message}) — ` +
        'the ledger is the grandfather register; refusing to scan without it',
    );
  }
  return parseBaseline(text);
}

/** The append-only records that are ratcheted but not ceiling-split. */
export function historicalRecordEntries(baseline: FileSizeBaseline): Map<string, HistoricalRecord> {
  return new Map((baseline.historicalRecords ?? []).map((entry) => [entry.path, entry]));
}

/** Flatten both provenance groups into the one ledger the evaluation uses. */
export function ledgerEntries(baseline: FileSizeBaseline): Map<string, LedgerEntry> {
  const ledger = new Map<string, LedgerEntry>();
  for (const [group, entries] of [
    ['inventory', baseline.inventory.files],
    ['adoptionBand', baseline.adoptionBand.files],
  ] as const) {
    for (const entry of entries) ledger.set(entry.path, { ...entry, group });
  }
  return ledger;
}
