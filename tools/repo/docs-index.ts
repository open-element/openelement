import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve, normalize } from 'node:path';
import { type Dirent, existsSync, readdirSync, writeFileSync, readFileSync } from 'node:fs';

/**
 * Read a file, or `undefined` when it is missing or unreadable.
 *
 * Deliberately not `existsSync()` followed by a read: that check-then-use shape
 * is a filesystem race (CodeQL js/file-system-race); the read itself is the
 * authoritative existence test.
 */
function readTextIfExists(absolute: string): string | undefined {
  try {
    return readFileSync(absolute, 'utf8');
  } catch {
    return undefined;
  }
}

/** List a directory, or `undefined` when it is missing or unreadable. */
function listDirIfExists(absolute: string): string[] | undefined {
  try {
    return readdirSync(absolute);
  } catch {
    return undefined;
  }
}

export const ARCH_DIR = 'docs/architecture';
export const ARCH_INDEX_PATH = 'docs/architecture/README.md';
const ARCH_INDEX_BLOCK = 'docs-architecture-index';
export const GOVERNING_ENTRY_PATH = 'docs/agent-contract.md';
/** The closed front-matter vocabulary. Unknown keys fail closed (typos). */
const FRONT_MATTER_KEYS = ['status', 'topic', 'summary', 'translation_of'] as const;
const DOC_STATUSES = ['active', 'historical'] as const;
type DocStatus = (typeof DOC_STATUSES)[number];

/** Entry points outside `docs/architecture/` that belong to the current view. */
const EXTERNAL_ENTRIES = [
  { path: 'docs/adr/README.md', label: 'Active decision records' },
  { path: 'docs/release/release-state.json', label: 'Release state' },
] as const;

interface DocMeta {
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

function report(
  violations: DocsIndexViolation[],
  kind: string,
  file: string,
  detail: string,
): void {
  violations.push({ kind, file, detail });
}

interface FrontMatter {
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
function extractTitle(body: string): string | undefined {
  const match = /^#\s+(.+)$/m.exec(body);
  return match?.[1]?.trim();
}

/** Render one generated block with its stable markers. */
function renderBlock(name: string, body: string): string {
  return [MARKER(name, 'begin'), '', body.trimEnd(), '', MARKER(name, 'end')].join('\n');
}

/** Replace the generated block in `text`; a missing marker pair is a violation. */
function upsertBlock(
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

function loadDocs(root: string, violations: DocsIndexViolation[]): DocMeta[] {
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

/** Generate the architecture index from front matter and check links throughout docs/. */

/** The repo-relative link target from `file` to `target`. */
function relativeLink(file: string, target: string): string {
  const from = dirname(file);
  const link = relative(from, target).split('\\').join('/');
  return link.startsWith('.') ? link : `./${link}`;
}

/** Render the generated block for `docs/architecture/README.md`. */
function renderArchitectureIndex(docs: DocMeta[]): string {
  const file = ARCH_INDEX_PATH;
  const translations = new Map<string, DocMeta[]>();
  for (const doc of docs) {
    if (doc.translationOf === undefined) continue;
    const list = translations.get(doc.translationOf) ?? [];
    list.push(doc);
    translations.set(doc.translationOf, list);
  }
  const rows = (status: DocStatus): string[] =>
    docs
      .filter((doc) => doc.status === status && doc.translationOf === undefined)
      .sort((a, b) => a.topic.localeCompare(b.topic) || a.path.localeCompare(b.path))
      .map((doc) => {
        const twins = translations.get(doc.path) ?? [];
        const label = twins
          .map((twin) => `[${twin.title}](${relativeLink(file, twin.path)})`)
          .join(' · ');
        const name = `[${doc.title}](${relativeLink(file, doc.path)})${label === '' ? '' : ` (${label})`}`;
        return `| ${doc.topic} | ${name} | ${doc.summary} |`;
      });
  const active = rows('active');
  const historical = rows('historical');
  // Keep every required link visible to checkDocsLinks, even after regeneration.
  const external = EXTERNAL_ENTRIES.map(
    (entry) => `- [${entry.label}](${relativeLink(file, entry.path)})`,
  );
  const lines: string[] = [
    '## In force',
    '',
    'Every active document in this directory and the governing entry point outside it. The',
    "authority is each document's `status:` / `topic:` / `summary:` front matter; this table is",
    'generated by `tools/repo/docs-index.ts --write` and a hand edit fails `docs-index:check`.',
    '',
    '| Topic | Document | Summary |',
    '| --- | --- | --- |',
    ...active,
    '',
    ...(historical.length
      ? [
          '## Historical / evidence records (read-only)',
          '',
          'These records explain earlier decisions and measurements. Current requirements appear above.',
          '',
          '| Topic | Document | Summary |',
          '| --- | --- | --- |',
          ...historical,
          '',
        ]
      : []),
    '## Governing entry points outside this directory',
    '',
    ...external,
    '',
    'A second active statement of the same topic is a defect. A change that alters which document is',
    'active updates the document front matter and runs `docs-index:write` in the same commit.',
  ];
  return lines.join('\n');
}

/** Resolve every relative link in `docs/`. */
function checkDocsLinks(root: string): DocsIndexViolation[] {
  const violations: DocsIndexViolation[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        walk(absolute);
        continue;
      }
      if (!entry.name.endsWith('.md')) continue;
      const path = relative(root, absolute).split('\\').join('/');
      const text = readTextIfExists(absolute);
      if (text === undefined) continue;
      for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const target = match[1]!;
        if (
          target.startsWith('https://') ||
          target.startsWith('http://') ||
          target.startsWith('mailto:') ||
          target.startsWith('#')
        ) {
          continue;
        }
        const file = target.split('#')[0]!;
        if (file === '') continue;
        const resolved = resolve(dirname(absolute), file);
        if (!existsSync(resolved)) {
          report(
            violations,
            'broken-doc-link',
            path,
            `link target ${JSON.stringify(target)} does not resolve (from ${path})`,
          );
        }
      }
    }
  };
  walk(join(root, 'docs'));
  return violations;
}

function inspectIndex(root: string, write: boolean): DocsIndexReport {
  const violations: DocsIndexViolation[] = [];
  const docs = loadDocs(root, violations);
  const architectureIndex = renderArchitectureIndex(docs);
  const path = join(root, ARCH_INDEX_PATH);
  const text = readTextIfExists(path);
  if (text === undefined) {
    report(
      violations,
      'missing-index-file',
      ARCH_INDEX_PATH,
      'generated index file does not exist',
    );
  } else {
    const updated = upsertBlock(text, ARCH_INDEX_BLOCK, architectureIndex);
    if (!updated) {
      report(
        violations,
        'missing-generated-block',
        ARCH_INDEX_PATH,
        `file is missing the gen:begin/gen:end ${ARCH_INDEX_BLOCK} marker pair`,
      );
    } else if (updated.changed) {
      if (write) writeFileSync(path, updated.text);
      else
        report(
          violations,
          'index-drift',
          ARCH_INDEX_PATH,
          'generated block is stale. Run `node tools/repo/docs-index.ts --write`',
        );
    }
  }
  violations.push(...checkDocsLinks(root));
  return { docs, violations, architectureIndex };
}

export function checkDocsIndex(root = '.'): DocsIndexReport {
  return inspectIndex(root, false);
}

export function writeDocsIndex(root = '.'): DocsIndexReport {
  return inspectIndex(root, true);
}

// The index already validates front matter and resolves translation targets.
export function principleOutline(text: string, marker: string) {
  const sections = text.split(/^## /m).slice(1);
  const principles = sections.flatMap((section) => {
    const number = /^P(\d+)\b/.exec(section)?.[1];
    return number ? [number + (section.includes(marker) ? '+' : '-')] : [];
  });
  return { headings: sections.length, principles };
}

function checkPrinciples(root: string, result: DocsIndexReport) {
  const en = 'docs/architecture/design-principles.md';
  const zh = 'docs/architecture/design-principles.zh.md';
  const original = principleOutline(readTextIfExists(join(root, en)) ?? '', 'Litmus:');
  const translated = principleOutline(readTextIfExists(join(root, zh)) ?? '', '判别问句：');
  if (
    !result.docs.some((d) => d.path === zh && d.translationOf === en) ||
    !original.principles.length ||
    original.headings !== translated.headings ||
    original.principles.join() !== translated.principles.join()
  ) {
    report(
      result.violations,
      'translation-drift',
      zh,
      'Check heading counts, principle numbers and litmus markers against ' + en,
    );
  }
}

export function adrErrors(index: string, records: Map<string, string>): string[] {
  const errors: string[] = [];
  const remaining = new Set(records.keys());
  const states = ['SUPERSEDED', 'RETIRED', 'EXECUTED', 'AMENDED'];
  const rows = index.split(/\r?\n/).filter((line) => line.startsWith('- '));
  if (!rows.length) errors.push('Empty decision index');
  for (const row of rows) {
    const match = /^- \[[^\]]+\]\((?:\.\/)?(ADR-\d{4}-[\w-]+\.md)\)(?:\s+—\s+([A-Z]+)\b.*)?$/.exec(
      row,
    );
    if (!match) {
      errors.push('Invalid decision link ' + row);
      continue;
    }
    const file = match[1]!;
    const annotation = match[2];
    const text = records.get(file);
    if (!remaining.delete(file) || text === undefined) {
      errors.push('Missing or duplicate decision ' + file);
      continue;
    }
    const start = text.search(/^-\s+\*{0,2}Status\*{0,2}:/im);
    if (start < 0) {
      errors.push('Missing status in ' + file);
      continue;
    }
    const banner = text
      .slice(start, start + 600)
      .split(/\r?\n/)
      .slice(0, 6)
      .join('\n');
    const declared = states.find((token) => new RegExp('\\b' + token + '\\b').test(banner));
    if (declared && declared !== 'AMENDED') {
      if (annotation !== declared) errors.push(file + ' requires ' + declared);
    } else if (
      annotation &&
      (annotation !== 'AMENDED' || !(declared || /^##\s+Amend(?:ed|ment)\b/m.test(text)))
    ) {
      errors.push(file + ' does not support ' + annotation);
    }
  }
  for (const file of remaining) errors.push('Unlisted decision ' + file);
  return errors;
}

function main(): number {
  const write = process.argv.includes('--write');
  let root = '.';
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--root=')) root = arg.slice('--root='.length);
  }
  const absoluteRoot = resolve(root);
  const result = write ? writeDocsIndex(absoluteRoot) : checkDocsIndex(absoluteRoot);
  checkPrinciples(absoluteRoot, result);
  const dir = join(absoluteRoot, 'docs/adr');
  const records = new Map<string, string>();
  for (const file of readdirSync(dir)) {
    if (/^ADR-.*\.md$/.test(file)) records.set(file, readTextIfExists(join(dir, file)) ?? '');
  }
  for (const error of adrErrors(readTextIfExists(join(dir, 'README.md')) ?? '', records)) {
    report(result.violations, 'adr-index', 'docs/adr/README.md', error);
  }
  if (result.violations.length > 0) {
    if (write) {
      console.error(`docs-index:write: ${result.violations.length} violation(s) remain:`);
    } else {
      console.error(`docs-index:check: ${result.violations.length} violation(s):`);
    }
    for (const violation of result.violations) {
      console.error(`  ${violation.kind}: ${violation.file}: ${violation.detail}`);
    }
    return 1;
  }
  console.log(
    `docs-index:${write ? 'write' : 'check'}: ${result.docs.length} documents indexed, links resolve.`,
  );
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main();
}
