import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { adrErrors, principleOutline, checkDocsIndex, writeDocsIndex } from './docs-index.ts';
import {
  ARCH_DIR,
  ARCH_INDEX_PATH,
  GOVERNING_ENTRY_PATH,
  parseFrontMatter,
  type DocsIndexReport,
  type DocsIndexViolation,
} from './docs-index.ts';
/** Hand text plus the marker pair the writer fills, never touching the prose. */
const ARCH_README = [
  '# Architecture',
  '',
  'A hand-written preamble the generator must leave alone.',
  '',
  '<!-- gen:begin docs-architecture-index -->',
  '<!-- gen:end docs-architecture-index -->',
  '',
  'A hand-written coda the generator must leave alone.',
  '',
].join('\n');

const ACTIVE_ALPHA_PATH = `${ARCH_DIR}/z-active.md`;
const ACTIVE_ZETA_PATH = `${ARCH_DIR}/a-active.md`;
const HISTORICAL_PATH = `${ARCH_DIR}/historical.md`;
const ADR_INDEX_PATH = 'docs/adr/README.md';
const RELEASE_STATE_PATH = 'docs/release/release-state.json';

function metadataDoc(lines: readonly string[], title: string): string {
  return ['---', ...lines, '---', '', `# ${title}`, '', 'Fixture body.', ''].join('\n');
}

function document(status: string, topic: string, summary: string, title: string): string {
  return metadataDoc([`status: ${status}`, `topic: ${topic}`, `summary: ${summary}`], title);
}

function translationDoc(target: string, title: string): string {
  return metadataDoc(['status: active', `translation_of: ${target}`], title);
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function writeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'openelement-docs-index-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
  return root;
}

/** A complete, clean tree; `overrides` adds/replaces a file (null removes it). */
function fixture(overrides: Record<string, string | null> = {}): string {
  const files: Record<string, string> = {
    [ARCH_INDEX_PATH]: ARCH_README,
    [ACTIVE_ALPHA_PATH]: document('active', 'Alpha topic', 'First summary.', 'Alpha doc'),
    [ACTIVE_ZETA_PATH]: document('active', 'Zeta topic', 'Second summary.', 'Zeta doc'),
    [HISTORICAL_PATH]: document(
      'historical',
      'Historical record',
      'The old record.',
      'Historical doc',
    ),
    [GOVERNING_ENTRY_PATH]: document(
      'active',
      'Agent contract',
      'The governing entry point.',
      'Agent contract',
    ),
    [ADR_INDEX_PATH]: '# Decision records\n',
    [RELEASE_STATE_PATH]: '{}\n',
  };
  for (const [path, content] of Object.entries(overrides)) {
    if (content === null) delete files[path];
    else files[path] = content;
  }
  return writeRoot(files);
}

function settled(root: string): DocsIndexReport {
  writeDocsIndex(root);
  return checkDocsIndex(root);
}

function kinds(violations: DocsIndexViolation[]): string[] {
  return violations.map((violation) => violation.kind);
}

function expectViolation(report: DocsIndexReport, kind: string, file: string): DocsIndexViolation {
  const hit = report.violations.find(
    (violation) => violation.kind === kind && violation.file === file,
  );
  expect(
    hit,
    `expected ${kind} on ${file}; got ${
      report.violations.map((violation) => `${violation.kind} on ${violation.file}`).join('; ') ||
      'no violations'
    }`,
  ).toBeDefined();
  return hit!;
}

function read(root: string, path: string): string {
  return readFileSync(join(root, path), 'utf8');
}

function write(root: string, path: string, text: string): void {
  writeFileSync(join(root, path), text);
}

test('parseFrontMatter reads a flat scalar block and strips quoted values', () => {
  const parsed = parseFrontMatter(
    [
      '---',
      'status: "active"',
      "topic: 'quoted topic'",
      'summary: plain summary',
      '---',
      '',
      '# Title',
      '',
      'Body',
      '',
    ].join('\n'),
  );
  expect(parsed?.data).toEqual({
    status: 'active',
    topic: 'quoted topic',
    summary: 'plain summary',
  });
  expect(parsed?.body).toBe('\n# Title\n\nBody\n');
});

test('parseFrontMatter rejects a missing or unterminated block', () => {
  expect(parseFrontMatter('# Title\n\nBody\n')).toBeUndefined();
  expect(parseFrontMatter('---\nstatus: active\n# Unterminated\n')).toBeUndefined();
});

test('parseFrontMatter rejects malformed, nested and duplicate keys instead of guessing', () => {
  for (const text of [
    '---\nstatus active\n---\n',
    '---\nstatus: active\nmetadata:\n  owner: someone\n---\n',
    '---\nstatus: active\nstatus: historical\n---\n',
    '---\nStatus: active\n---\n',
  ]) {
    expect(parseFrontMatter(text), text).toBeUndefined();
  }
});

test('a valid tree round-trips: writeDocsIndex then checkDocsIndex is clean', () => {
  const root = fixture();
  const written = writeDocsIndex(root);
  expect(written.violations).toEqual([]);
  const report = checkDocsIndex(root);
  expect(report.violations).toEqual([]);
  expect(report.docs.map((doc) => `${doc.status}:${doc.topic}`).sort()).toEqual([
    'active:Agent contract',
    'active:Alpha topic',
    'active:Zeta topic',
    'historical:Historical record',
  ]);
  const readme = read(root, ARCH_INDEX_PATH);
  expect(readme).toContain('A hand-written preamble the generator must leave alone.');
  expect(readme).toContain('A hand-written coda the generator must leave alone.');
  expect(readme).toContain(report.architectureIndex);
});

test('the generated index sorts active rows by topic and links the external entry points', () => {
  const root = fixture();
  const written = writeDocsIndex(root);
  const index = written.architectureIndex;
  const position = (marker: string): number => {
    const at = index.indexOf(marker);
    expect(at, `missing ${JSON.stringify(marker)} from the generated block`).toBeGreaterThanOrEqual(
      0,
    );
    return at;
  };
  // z-active.md carries "Alpha topic" and a-active.md carries "Zeta topic": a
  // path-ordered table would invert this pair, so the shown order is topic order.
  expect(position('| Agent contract |')).toBeLessThan(position('| Alpha topic |'));
  expect(position('| Alpha topic |')).toBeLessThan(position('| Zeta topic |'));
  const historicalSection = position('## Historical / evidence records (read-only)');
  expect(position('| Alpha topic |')).toBeLessThan(historicalSection);
  expect(position('| Historical record |')).toBeGreaterThan(historicalSection);
  expect(index).toContain('| Alpha topic | [Alpha doc](./z-active.md) | First summary. |');
  expect(index).toContain(
    '| Historical record | [Historical doc](./historical.md) | The old record. |',
  );
  expect(index).toContain('- [Active decision records](../adr/README.md)');
  expect(index).toContain('- [Release state](../release/release-state.json)');
  const current = writeDocsIndex(fixture({ [HISTORICAL_PATH]: null }));
  expect(current.architectureIndex).not.toContain('## Historical');
});

test('regenerating the index cannot hide a missing governing link', () => {
  const report = settled(fixture({ [RELEASE_STATE_PATH]: null }));
  expectViolation(report, 'broken-doc-link', ARCH_INDEX_PATH);
});

test('a hand edit inside a generated block is index-drift and never becomes the authority', () => {
  const root = fixture();
  const settledReport = writeDocsIndex(root);
  expect(settledReport.violations).toEqual([]);
  const before = settledReport.docs.map((doc) => [doc.path, doc.topic, doc.summary]);
  const readmePath = join(root, ARCH_INDEX_PATH);
  const original = readFileSync(readmePath, 'utf8');
  const handEdited = original.replace('| Alpha topic |', '| Tampered topic |');
  expect(handEdited).not.toBe(original);
  writeFileSync(readmePath, handEdited);
  const report = checkDocsIndex(root);
  expect(kinds(report.violations)).toEqual(['index-drift']);
  expect(report.violations[0]!.file).toBe(ARCH_INDEX_PATH);
  expect(report.architectureIndex).not.toContain('Tampered topic');
  // The README is a rendered view: the hand edit changes no document's authority.
  expect(report.docs.map((doc) => [doc.path, doc.topic, doc.summary])).toEqual(before);
});

test('a document without a front-matter block is missing-front-matter', () => {
  const report = settled(
    fixture({ [ACTIVE_ALPHA_PATH]: '# Alpha doc\n\nA governing document with no metadata.\n' }),
  );
  expect(kinds(report.violations)).toEqual(['missing-front-matter']);
  expectViolation(report, 'missing-front-matter', ACTIVE_ALPHA_PATH);
});

test('a status outside the closed vocabulary is invalid-status', () => {
  const report = settled(
    fixture({ [ACTIVE_ALPHA_PATH]: document('retired', 'Alpha topic', 'First summary.', 'Alpha') }),
  );
  expect(kinds(report.violations)).toEqual(['invalid-status']);
  expectViolation(report, 'invalid-status', ACTIVE_ALPHA_PATH);
});

test('a document whose front matter has no topic is missing-topic', () => {
  const report = settled(
    fixture({
      [ACTIVE_ALPHA_PATH]: metadataDoc(['status: active', 'summary: First summary.'], 'Alpha doc'),
    }),
  );
  expect(kinds(report.violations)).toEqual(['missing-topic']);
  expectViolation(report, 'missing-topic', ACTIVE_ALPHA_PATH);
});

test('a document whose front matter has no summary is missing-summary', () => {
  const report = settled(
    fixture({
      [ACTIVE_ALPHA_PATH]: metadataDoc(['status: active', 'topic: Alpha topic'], 'Alpha doc'),
    }),
  );
  expect(kinds(report.violations)).toEqual(['missing-summary']);
  expectViolation(report, 'missing-summary', ACTIVE_ALPHA_PATH);
});

test('an unknown front-matter key fails closed', () => {
  const report = settled(
    fixture({
      [ACTIVE_ALPHA_PATH]: metadataDoc(
        ['status: active', 'topic: Alpha topic', 'summary: First summary.', 'owner: someone'],
        'Alpha doc',
      ),
    }),
  );
  expect(kinds(report.violations)).toEqual(['unknown-front-matter-key']);
  const violation = expectViolation(report, 'unknown-front-matter-key', ACTIVE_ALPHA_PATH);
  expect(violation.detail).toContain('"owner"');
});

test('two active documents claiming the same topic are reported', () => {
  const report = settled(
    fixture({
      [`${ARCH_DIR}/dup-a.md`]: document('active', 'Duplicate topic', 'One.', 'Dup A'),
      [`${ARCH_DIR}/dup-b.md`]: document('active', 'Duplicate topic', 'Two.', 'Dup B'),
    }),
  );
  expect(kinds(report.violations)).toEqual(['duplicate-active-topic']);
  const violation = expectViolation(report, 'duplicate-active-topic', `${ARCH_DIR}/dup-b.md`);
  expect(violation.detail).toContain('Duplicate topic');
});

test('a translation twin inherits its target topic and is rendered in the same row', () => {
  const twinPath = `${ARCH_DIR}/z-active.zh.md`;
  const report = settled(
    fixture({ [twinPath]: translationDoc(ACTIVE_ALPHA_PATH, 'Alpha doc (中文)') }),
  );
  expect(report.violations).toEqual([]);
  const twin = report.docs.find((doc) => doc.path === twinPath);
  expect(twin?.topic).toBe('Alpha topic');
  expect(twin?.summary).toBe('First summary.');
  expect(report.architectureIndex).toContain(
    '| Alpha topic | [Alpha doc](./z-active.md) ([Alpha doc (中文)](./z-active.zh.md)) | First summary. |',
  );
  // One row, not two: a translation is not a second active statement of a topic.
  expect(report.architectureIndex.match(/\| Alpha topic \|/g)).toHaveLength(1);
});

test('a translation_of target that is missing or not a listed document is reported', () => {
  const twinPath = `${ARCH_DIR}/orphan.zh.md`;
  const missing = settled(
    fixture({ [twinPath]: translationDoc(`${ARCH_DIR}/does-not-exist.md`, 'Orphan 中文') }),
  );
  expectViolation(missing, 'translation-target-missing', twinPath);
  const unlisted = settled(fixture({ [twinPath]: translationDoc(ARCH_INDEX_PATH, 'Orphan 中文') }));
  const violation = expectViolation(unlisted, 'translation-target-missing', twinPath);
  expect(violation.detail).toContain('not a listed document');
});

test('a broken relative link in an active document is broken-doc-link', () => {
  const root = fixture();
  expect(writeDocsIndex(root).violations).toEqual([]);
  const activeDoc = join(root, ACTIVE_ALPHA_PATH);
  writeFileSync(
    activeDoc,
    `${readFileSync(activeDoc, 'utf8')}\n[Missing note](./missing-note.md)\n`,
  );
  const report = checkDocsIndex(root);
  expect(kinds(report.violations)).toEqual(['broken-doc-link']);
  const violation = expectViolation(report, 'broken-doc-link', ACTIVE_ALPHA_PATH);
  expect(violation.detail).toContain('missing-note.md');
});

test('two consecutive writes produce identical bytes', () => {
  const root = fixture();
  writeDocsIndex(root);
  const first = read(root, ARCH_INDEX_PATH);
  writeDocsIndex(root);
  expect(read(root, ARCH_INDEX_PATH)).toEqual(first);
});

test('a missing marker pair is missing-generated-block, not silent acceptance', () => {
  const root = fixture();
  expect(writeDocsIndex(root).violations).toEqual([]);
  write(root, ARCH_INDEX_PATH, '# Architecture\n\nHand text with the generated block removed.\n');
  const report = checkDocsIndex(root);
  expect(kinds(report.violations)).toEqual(['missing-generated-block']);
  expect(report.violations[0]!.file).toBe(ARCH_INDEX_PATH);
  expect(report.violations[0]!.detail).toContain('docs-architecture-index');
});

test('design translations preserve principle order and litmus markers', () => {
  const en = principleOutline('## P1 One\nLitmus: a\n## P2 Two', 'Litmus:');
  expect(en).toEqual({ headings: 2, principles: ['1+', '2-'] });
  expect(principleOutline('## P1 一\n判别问句：甲\n## P2 二', '判别问句：')).toEqual(en);
  expect(principleOutline('## P1 一\n## P2 二\n判别问句：乙', '判别问句：')).not.toEqual(en);
});

test('the decision index covers every record once and reflects declared statuses', () => {
  const file = 'ADR-0001-example.md';
  const row = '- [Example](./' + file + ')';
  const check = (index: string, text = '- Status: Active') =>
    adrErrors(index, new Map([[file, text]]));
  expect(check(row)).toEqual([]);
  expect(check(row + ' — RETIRED', '- **Status**: RETIRED')).toEqual([]);
  expect(check(row + ' — AMENDED', '- Status: Active\n## Amendment')).toEqual([]);
  for (const index of [
    '',
    row + '\n' + row,
    row.replace('0001', '0002'),
    row.replace(file, 'other.md'),
    row + ' — UNKNOWN',
    row + ' — RETIRED',
    row + ' — AMENDED',
  ]) {
    expect(check(index), index).not.toEqual([]);
  }
  expect(check(row, '')).not.toEqual([]);
  expect(check(row, '- Status: Active\n  SUPERSEDED')).not.toEqual([]);
  expect(check(row + ' — EXECUTED', '- Status: RETIRED')).not.toEqual([]);
});
