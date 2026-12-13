import { dirname, join, normalize } from 'node:path';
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
/** The closed front-matter vocabulary. Unknown keys fail closed (typos). */
export const FRONT_MATTER_KEYS = ['status', 'topic', 'summary', 'translation_of'] as const;
export const DOC_STATUSES = ['active', 'historical'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

/** Entry points outside `docs/architecture/` that belong to the current view. */
export const EXTERNAL_ENTRIES = [
  { path: 'docs/adr/README.md', label: 'Active decision records' },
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

export interface DocsIndexViolation {
  kind: string;
  file: string;
  detail: string;
}

export interface DocsIndexReport {
  docs: DocMeta[];
  violations: DocsIndexViolation[];
  architectureIndex: string;
}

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

/** Read every document that carries front matter. */
function loadDoc(
  root: string,
  path: string,
  violations: DocsIndexViolation[],
): DocMeta | undefined {
  const absolute = join(root, path);
  const text = readTextIfExists(absolute);
  if (text === undefined) {
    report(violations, 'missing-document', path, 'document does not exist in the tree');
    return undefined;
  }
  const frontMatter = parseFrontMatter(text);
  if (frontMatter === undefined) {
    report(
      violations,
      'missing-front-matter',
      path,
      'document has no parseable `---` front matter block (status/topic/summary)',
    );
    return undefined;
  }
  const title = extractTitle(frontMatter.body);
  if (title === undefined) {
    report(violations, 'missing-title', path, 'document has no `# ` heading');
    return undefined;
  }
  for (const key of Object.keys(frontMatter.data)) {
    if (!(FRONT_MATTER_KEYS as readonly string[]).includes(key)) {
      report(
        violations,
        'unknown-front-matter-key',
        path,
        `unknown front-matter key ${JSON.stringify(key)}; allowed: ${FRONT_MATTER_KEYS.join(', ')}`,
      );
    }
  }
  const status = frontMatter.data['status'];
  if (status === undefined || !(DOC_STATUSES as readonly string[]).includes(status)) {
    report(
      violations,
      'invalid-status',
      path,
      `front matter status must be one of ${DOC_STATUSES.join(' | ')} (got ${JSON.stringify(status)})`,
    );
    return undefined;
  }
  const translationOf = frontMatter.data['translation_of'];
  if (translationOf !== undefined) {
    // Accept both a sibling-relative filename and a repo-relative path.
    const target = normalize(
      translationOf.startsWith('docs/') ? translationOf : join(dirname(path), translationOf),
    )
      .split('\\')
      .join('/');
    return {
      path,
      status: status as DocStatus,
      topic: '',
      summary: '',
      title,
      translationOf: target,
    };
  }
  const topic = frontMatter.data['topic'];
  const summary = frontMatter.data['summary'];
  if (topic === undefined || topic.trim() === '') {
    report(violations, 'missing-topic', path, 'front matter `topic` is required');
    return undefined;
  }
  if (summary === undefined || summary.trim() === '') {
    report(violations, 'missing-summary', path, 'front matter `summary` is required');
    return undefined;
  }
  if (topic.length > 100) {
    report(violations, 'topic-too-long', path, 'topic must be at most 100 characters');
    return undefined;
  }
  if (summary.length > 300) {
    report(violations, 'summary-too-long', path, 'summary must be at most 300 characters');
    return undefined;
  }
  return { path, status: status as DocStatus, topic, summary, title };
}

export function loadDocs(root: string, violations: DocsIndexViolation[]): DocMeta[] {
  const dir = join(root, ARCH_DIR);
  const listing = listDirIfExists(dir);
  if (listing === undefined) {
    report(violations, 'missing-directory', ARCH_DIR, 'the architecture directory does not exist');
    return [];
  }
  const files = listing
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort()
    .map((name) => `${ARCH_DIR}/${name}`);
  const paths = [...files, GOVERNING_ENTRY_PATH];
  const docs = paths
    .map((path) => loadDoc(root, path, violations))
    .filter((doc): doc is DocMeta => doc !== undefined);

  // Translations inherit topic/summary from their target and are rendered with it.
  for (const doc of docs) {
    if (doc.translationOf === undefined) continue;
    const target = docs.find((candidate) => candidate.path === doc.translationOf);
    if (target === undefined) {
      report(
        violations,
        'translation-target-missing',
        doc.path,
        `translation_of points at ${JSON.stringify(doc.translationOf)}, which is not a listed document`,
      );
      continue;
    }
    if (target.translationOf !== undefined || target.status !== doc.status) {
      report(
        violations,
        'translation-target-invalid',
        doc.path,
        'a translation must point at a non-translation document with the same status',
      );
      continue;
    }
    doc.topic = target.topic;
    doc.summary = target.summary;
  }

  // One active document per topic (P6/ governance rule): translations excluded.
  const seen = new Map<string, string>();
  for (const doc of docs) {
    if (doc.status !== 'active' || doc.translationOf !== undefined) continue;
    const previous = seen.get(doc.topic);
    if (previous !== undefined) {
      report(
        violations,
        'duplicate-active-topic',
        doc.path,
        `topic ${JSON.stringify(doc.topic)} is already active at ${previous}`,
      );
    } else {
      seen.set(doc.topic, doc.path);
    }
  }
  return docs;
}
