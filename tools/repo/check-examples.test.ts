/**
 * check-examples.ts contract (S6-04).
 *
 * The checker freezes the examples' release-gate truth: every example declares
 * `gated` or `manual` in `examples/README.md`, a manual example says so in its
 * own README, a gated row names an existing consumer, and every candidate
 * tarball reference names exactly the six retained packages at the current
 * source version (the drift the release bump used to leave behind).
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { parse } from 'yaml';
import {
  DEV_SERVER_DEPENDENCY_OVERRIDES,
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
} from '../../packages/create/src/version.ts';
import { STARTER_DEV_SERVER_PNPM_OVERRIDES } from '../release/starter-pnpm-config.ts';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import {
  EXAMPLES_README,
  checkExamples,
  expectedCandidateTarballs,
  parseExamplesGateTable,
} from './check-examples.ts';

const TARBALLS = expectedCandidateTarballs();
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** Write a scratch repository tree from repo-relative path → content. */
async function scratchRoot(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-examples-check-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}

const GOOD_README = [
  '# Examples',
  '',
  '| Example | Release gate | Evidence |',
  '| --- | --- | --- |',
  '| `alpha` | gated | `tools/consumer.ts` builds it. |',
  '| `beta` | manual | run by hand. |',
  '',
].join('\n');

/** The two-example base tree: one gated, one manual, each README present. */
function baseFiles(overrides: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    [EXAMPLES_README]: GOOD_README,
    'examples/alpha/package.json': '{}\n',
    'examples/alpha/README.md': '# Alpha\n',
    'examples/beta/package.json': '{}\n',
    'examples/beta/README.md': '# Beta\n\nThis example is not part of the release gate.\n',
    'tools/consumer.ts': '// gate consumer\n',
    ...overrides,
  };
}

test('a well-formed examples tree passes and reports its declared rows', async () => {
  const root = await scratchRoot(baseFiles());
  const report = await checkExamples(root);
  expect(report.violations).toEqual([]);
  expect(report.rows.map((row) => [row.example, row.status])).toEqual([
    ['alpha', 'gated'],
    ['beta', 'manual'],
  ]);
});

test('the real repository tree passes', async () => {
  const report = await checkExamples(REPO_ROOT);
  expect(report.violations).toEqual([]);
  expect(report.rows.length).toBeGreaterThan(0);
});

test('a missing examples README is a violation, not a silent pass', async () => {
  const files = baseFiles();
  delete files[EXAMPLES_README];
  const report = await checkExamples(await scratchRoot(files));
  expect(report.violations.join('\n')).toContain('missing or unreadable');
});

test('a new example without a declared status is a violation', async () => {
  const report = await checkExamples(
    await scratchRoot(baseFiles({ 'examples/gamma/package.json': '{}\n' })),
  );
  expect(report.violations.join('\n')).toContain("no gate-status row for 'gamma'");
});

test('a manual example must say so in its own README', async () => {
  const files = baseFiles({ 'examples/beta/README.md': '# Beta\n\nInstall and run.\n' });
  const report = await checkExamples(await scratchRoot(files));
  expect(report.violations.join('\n')).toContain('examples/beta/README.md');
  expect(report.violations.join('\n')).toContain('not part of the release gate');
});

test('a gated row must name an existing consumer path', async () => {
  const readme = GOOD_README.replace(
    '`tools/consumer.ts` builds it.',
    '`tools/missing-consumer.ts` builds it.',
  );
  const files = baseFiles({ [EXAMPLES_README]: readme });
  const report = await checkExamples(await scratchRoot(files));
  expect(report.violations.join('\n')).toContain("'alpha' is declared gated");
});

test('a duplicate or unknown gate-status row is a violation', async () => {
  const duplicated = `${GOOD_README}| \`beta\` | manual | again. |\n`;
  const unknown = `${GOOD_README}| \`ghost\` | manual | nowhere. |\n`;
  expect(
    (
      await checkExamples(await scratchRoot(baseFiles({ [EXAMPLES_README]: duplicated })))
    ).violations.join('\n'),
  ).toContain('duplicate');
  expect(
    (
      await checkExamples(await scratchRoot(baseFiles({ [EXAMPLES_README]: unknown })))
    ).violations.join('\n'),
  ).toContain("names no example 'ghost'");
});

test('a stale candidate tarball version is a violation', async () => {
  const stale = TARBALLS.map((name) => name.replace(PACKAGE_VERSION, '9.9.9-stale'));
  const files = baseFiles({
    'examples/beta/README.md': `# Beta\n\nnot part of the release gate\n\n${stale.join('\n')}\n`,
  });
  const report = await checkExamples(await scratchRoot(files));
  expect(report.violations.join('\n')).toContain('do not match the source version');
});

test('an incomplete candidate install set is a violation', async () => {
  const files = baseFiles({
    'examples/beta/README.md': `# Beta\n\nnot part of the release gate\n\n${TARBALLS[0]}\n`,
  });
  const report = await checkExamples(await scratchRoot(files));
  expect(report.violations.join('\n')).toContain('incomplete');
  expect(report.violations.join('\n')).toContain(TARBALLS[1]!);
});

test('the complete candidate install set at the current version passes', async () => {
  const files = baseFiles({
    'examples/beta/README.md': `# Beta\n\nnot part of the release gate\n\n${TARBALLS.join('\n')}\n`,
  });
  const report = await checkExamples(await scratchRoot(files));
  expect(report.violations).toEqual([]);
});

test('the parser ignores prose and malformed rows instead of guessing', () => {
  const rows = parseExamplesGateTable(
    [
      'Intro text',
      '| Example | Release gate | Evidence |',
      '| --- | --- | --- |',
      '| `alpha` | gated | `tools/consumer.ts` |',
      '| `beta` | not-a-status | run by hand |',
      '| `gamma` |  | missing evidence |',
      '| not-backticked | manual | run by hand |',
    ].join('\n'),
  );
  expect(rows).toEqual([{ example: 'alpha', status: 'gated', evidence: '`tools/consumer.ts`' }]);
});

test('Quote, Router and workspace installations follow the Create dev server policy', async () => {
  const read = (file: string) => readFile(join(REPO_ROOT, file), 'utf8');
  const quote = JSON.parse(await read('examples/quote/package.json'));
  const router = JSON.parse(await read('packages/router/package.json'));
  const peers = { '@hono/vite-dev-server': DEV_SERVER_STARTER_PIN, hono: HONO_STARTER_PIN };
  expect(quote.devDependencies).toMatchObject(peers);
  expect(router.peerDependencies).toMatchObject(peers);
  expect(quote.overrides).toEqual(DEV_SERVER_DEPENDENCY_OVERRIDES);
  expect(parse(await read('pnpm-workspace.yaml')).overrides).toMatchObject(
    STARTER_DEV_SERVER_PNPM_OVERRIDES,
  );
});
