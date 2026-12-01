/**
 * The docs-index model: the covered docs paths and marker names, the front-matter/status/history contract types, the violation/report/deps shapes, and the pure front-matter, title and generated-block helpers.
 */
import { readFileSync, readdirSync } from 'node:fs';

/**
 * Read a file, or `undefined` when it is missing or unreadable.
 *
 * Deliberately not `existsSync()` followed by a read: that check-then-use shape
 * is a filesystem race (CodeQL js/file-system-race); the read itself is the
 * authoritative existence test.
 */
export function readTextIfExists(absolute: string): string | undefined {
  try {
    return readFileSync(absolute, 'utf8');
  } catch {
    return undefined;
  }
}

/** List a directory, or `undefined` when it is missing or unreadable. */
export function listDirIfExists(absolute: string): string[] | undefined {
  try {
    return readdirSync(absolute);
  } catch {
    return undefined;
  }
}

export const ARCH_DIR = 'docs/architecture';
export const ARCH_INDEX_PATH = 'docs/architecture/README.md';
export const ARCH_INDEX_BLOCK = 'docs-architecture-index';
export const GOVERNING_ENTRY_PATH = 'docs/agent-contract.md';
export const LEGACY_DIR = 'docs/legacy';
export const LEGACY_ADR_DIR = 'docs/legacy/adr';
export const LEGACY_README_PATH = 'docs/legacy/README.md';
export const LEGACY_BLOCK = 'docs-legacy-register';
export const HISTORY_PATH = 'docs/history.json';

/** The closed front-matter vocabulary. Unknown keys fail closed (typos). */
export const FRONT_MATTER_KEYS = ['status', 'topic', 'summary', 'translation_of'] as const;
export const DOC_STATUSES = ['active', 'historical'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

/** Entry points outside `docs/architecture/` that belong to the current view. */
export const EXTERNAL_ENTRIES = [
  { path: 'docs/adr/README.md', label: 'Active decision records' },
  { path: 'docs/legacy/README.md', label: 'Archive and removal register' },
  { path: 'docs/release/release-state.json', label: 'Release state' },
] as const;

export interface DocMeta {
  path: string;
  status: DocStatus;
  topic: string;
  summary: string;
  title: string;
  translationOf?: string;
}

export interface HistoryRecovery {
  commit: string;
  path: string;
}

export interface HistoryEntry {
  kind: 'removed' | 'archived';
  path: string;
  date: string;
  title: string;
  carried: string;
  nowLivesIn: string[];
  noSuccessor?: boolean;
  status?: string;
  recovery: HistoryRecovery;
}

export interface HistoryFile {
  schemaVersion: 1;
  baselineCommit: string;
  entries: HistoryEntry[];
}

export interface DocsIndexViolation {
  kind: string;
  file: string;
  detail: string;
}

export interface DocsIndexReport {
  docs: DocMeta[];
  history: HistoryFile | undefined;
  violations: DocsIndexViolation[];
  architectureIndex: string;
  legacyRegister: string;
}

/** Injectable git port so the tests never shell out. */
export interface DocsIndexDeps {
  listDeletedSince?: (root: string, baselineCommit: string) => string[] | undefined;
  existedAtBaseline?: (root: string, baselineCommit: string, path: string) => boolean;
}

export const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MARKER = (name: string, edge: 'begin' | 'end'): string => `<!-- gen:${edge} ${name} -->`;

export function report(
  violations: DocsIndexViolation[],
  kind: string,
  file: string,
  detail: string,
): void {
  violations.push({ kind, file, detail });
}

export interface FrontMatter {
  data: Record<string, string>;
  body: string;
}

/**
 * Parse the leading `---` fenced metadata block. Only flat `key: value` scalars
 * are accepted: a nested or malformed block fails closed rather than guessing.
 */
export function parseFrontMatter(text: string): FrontMatter | undefined {
  if (!text.startsWith('---\n')) return undefined;
  const close = text.indexOf('\n---\n', 4);
  if (close === -1) return undefined;
  const raw = text.slice(4, close);
  const data: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    const match = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (match === null) return undefined;
    const key = match[1]!;
    let value = match[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (Object.hasOwn(data, key)) return undefined;
    data[key] = value;
  }
  return { data, body: text.slice(close + 5) };
}

/** The document's H1, used as the link label. */
export function extractTitle(body: string): string | undefined {
  const match = /^#\s+(.+)$/m.exec(body);
  return match?.[1]?.trim();
}

/** Render one generated block with its stable markers. */
export function renderBlock(name: string, body: string): string {
  return [MARKER(name, 'begin'), '', body.trimEnd(), '', MARKER(name, 'end')].join('\n');
}

/** Replace the generated block in `text`; a missing marker pair is a violation. */
export function upsertBlock(
  text: string,
  name: string,
  body: string,
): { text: string; changed: boolean } | undefined {
  const begin = MARKER(name, 'begin');
  const end = MARKER(name, 'end');
  const beginAt = text.indexOf(begin);
  const endAt = text.indexOf(end);
  if (beginAt === -1 || endAt === -1 || endAt < beginAt) return undefined;
  const next = `${text.slice(0, beginAt)}${renderBlock(name, body)}${text.slice(endAt + end.length)}`;
  return { text: next, changed: next !== text };
}
