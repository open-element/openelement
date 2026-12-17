import { gzip9FileBytes } from './check-doc-figures.ts';
import { fileURLToPath } from 'node:url';
import { join, relative, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';

/**
 * S5-10 guard: the dist-figure checker is a UNIT, not an import-time side
 * effect.
 *
 * The audited shape was a module-level mutable `failures` array plus the whole
 * measurement executing as top-level module code — importing the checker (for
 * a test, a report, or a second gate) ran the full dist scan and process.exit.
 * The checker now exports `checkDocFigures()` and only the CLI entry runs it.
 */

test('report measures emitted page and asset bytes', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'oe-doc-figures-'));
  try {
    await mkdir(join(dist, 'guide'));
    await mkdir(join(dist, 'reference'));
    await mkdir(join(dist, 'island-manifests'));
    await writeFile(join(dist, 'index.html'), '<img src="/photo.jpg">');
    await writeFile(join(dist, 'reference/index.html'), '<p>reference</p>');
    await writeFile(
      join(dist, 'guide/index.html'),
      '<link rel="alternate stylesheet" href="../site.css?v=1">' +
        '<link rel="stylesheet" href="https://openelement.org/site.css#repeat">' +
        '<link rel="stylesheet" href="//external.test/styles.css">' +
        '<video src="/clip.webm" poster="/photo.jpg"></video>' +
        '<img srcset="/unrequested.jpg 1x"><img src="https://external.test/photo.jpg">' +
        '<p>' +
        Array.from({ length: 200 }, (_, index) => `item ${index}`).join(' ') +
        '</p>',
    );
    await writeFile(join(dist, 'site.css'), 'body { color: black }');
    await writeFile(join(dist, 'photo.jpg'), Buffer.alloc(10));
    await writeFile(join(dist, 'clip.webm'), Buffer.alloc(20));
    await writeFile(join(dist, 'unrequested.jpg'), Buffer.alloc(25));
    await writeFile(join(dist, 'site.woff2'), Buffer.alloc(40));
    await writeFile(join(dist, 'island-manifests/home.json'), '{}');

    const { collectDocFigureReport } = await import('./check-doc-figures.ts');
    const report = await collectDocFigureReport(dist);
    const html = await gzip9FileBytes(join(dist, 'guide/index.html'));
    const css = await gzip9FileBytes(join(dist, 'site.css'));
    expect(report.pages.map(({ route }) => route).sort()).toEqual(['/', '/guide', '/reference']);
    expect(report.largestHtml).toEqual({ route: '/guide', bytes: html });
    expect(report.pages.find(({ route }) => route === '/guide')).toMatchObject({
      htmlGzipBytes: html,
      linkedStylesheetGzipBytes: css,
      referencedLocalMediaRawBytes: 30,
    });
    expect(report.medianExcludingReference).toEqual({
      htmlGzipBytes: html,
      linkedStylesheetGzipBytes: css,
    });
    expect(report.fontsRawBytes).toBe(40);
    expect(report.referencedLocalMediaRawBytes).toBe(30);
    expect(report.islandManifestRawBytes).toBe(2);

    await rm(join(dist, 'site.css'));
    await expect(collectDocFigureReport(dist)).rejects.toThrow(
      'Missing linked stylesheet site.css in guide/index.html',
    );
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

test('S5-10: importing the doc-figure checker executes no measurement', async () => {
  const log = console.log;
  const error = console.error;
  const seen: string[] = [];
  console.log = (...args: unknown[]) => seen.push(args.join(' '));
  console.error = (...args: unknown[]) => seen.push(args.join(' '));
  const exit = process.exit;
  let exited = false;
  // A top-level scan/exit would be observably different from an import.
  process.exit = ((code?: number) => {
    exited = true;
    throw new Error(`unexpected process.exit(${code}) during import`);
  }) as typeof process.exit;
  try {
    const module = await import('./check-doc-figures.ts');
    expect(typeof module.checkDocFigures).toBe('function');
  } finally {
    console.log = log;
    console.error = error;
    process.exit = exit;
  }
  expect(exited).toBe(false);
  expect(seen).toEqual([]);
});

test('S5-10 structural guard: failures are local to the unit and the CLI is guarded', async () => {
  const source = await readFile(new URL('./check-doc-figures.ts', import.meta.url), 'utf8');
  expect(source).toContain('if (import.meta.main)');
  expect(source).toContain('export async function checkDocFigures(): Promise<string[]>');
  // No module-level mutable failure accumulator: the only `const failures` is
  // inside the unit (plus the CLI entry's local).
  const beforeUnit = source.slice(0, source.indexOf('export async function checkDocFigures'));
  expect(beforeUnit).not.toContain('const failures');
});

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

/** Production TypeScript sources under a directory (guard paths, not test fixtures). */
async function productionSources(directory: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await productionSources(path)));
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      if (!entry.name.endsWith('.test.ts') && !entry.name.endsWith('.spec.ts')) out.push(path);
    }
  }
  return out;
}

const posix = (path: string): string => path.split('\\').join('/');

test('S5-09: the build plan and Site report use the single output-path-to-route rule', async () => {
  const canonicalRel = 'packages/router/src/vite/internal/ssg/island-manifest.ts';
  const canonical = await readFile(join(repoRoot, canonicalRel), 'utf8');
  expect(canonical).toContain('export function routeFromRelativePath');

  // Structural guard: the forward derivation (output-relative HTML path →
  // '/route') is ONE rule. Round 1 deleted the copy in the Site tools;
  // round 2 found a third in `router/vite/build-plan.ts` whose root page had
  // already drifted to '/index'. Scan every production source under
  // `packages/router/src` and `www/tools` for an HTML-suffix-stripping regex
  // literal and allow only the canonical rule plus the documented non-route
  // site (the flat-HTML → clean-URL FILE rename in ssg-render.ts, whose
  // `baseName` feeds `renameSync`, never a route string).
  const stripRule = /\/[^/\n]*\\\.html\$[^/\n]*\//g;
  const allowlist = new Map<string, { reason: string; hits: number }>([
    [canonicalRel, { reason: 'canonical output-path → route rule', hits: 1 }],
    [
      'packages/router/src/vite/internal/ssg/ssg-render.ts',
      {
        reason: 'flat-HTML → clean-URL FILE rename (baseName feeds renameSync, not a route)',
        hits: 1,
      },
    ],
  ]);
  const scanned = [
    ...(await productionSources(join(repoRoot, 'packages/router/src'))),
    ...(await productionSources(join(repoRoot, 'www/tools'))),
  ];
  expect(scanned.length, 'the structural scan must not be vacuous').toBeGreaterThan(0);
  const seen = new Map<string, number>();
  const offenders: string[] = [];
  for (const file of scanned) {
    const rel = posix(relative(repoRoot, file));
    const source = await readFile(file, 'utf8');
    const matches = [...source.matchAll(stripRule)];
    if (matches.length === 0) continue;
    seen.set(rel, matches.length);
    if (rel === canonicalRel) continue;
    if (!allowlist.has(rel)) {
      offenders.push(`${rel}: private output-path → route derivation (${matches.length})`);
      continue;
    }
    // Even an allow-listed file may not carry the ROUTE rule: stripping
    // `/index` together with `.html` is exactly the drifted copy the audit
    // found ('index.html' → '/index' instead of '/').
    if (matches.some((match) => /index/i.test(match[0]))) {
      offenders.push(`${rel}: route-shaped index.html derivation outside ${canonicalRel}`);
    }
  }
  for (const [rel, expected] of allowlist) {
    expect(
      seen.get(rel) ?? 0,
      `allow-listed site ${rel} (${expected.reason}) must keep exactly ${expected.hits} ` +
        'html-suffix strip(s)',
    ).toBe(expected.hits);
  }
  expect(offenders).toEqual([]);

  // The consumers import the canonical rule instead of re-spelling it.
  const buildPlan = await readFile(
    join(repoRoot, 'packages/router/src/vite/build-plan.ts'),
    'utf8',
  );
  expect(buildPlan).toContain("from './internal/ssg/island-manifest.ts'");
  expect(buildPlan).toContain('routeFromRelativePath(relative(outputDir, path))');
  const figures = await readFile(new URL('./check-doc-figures.ts', import.meta.url), 'utf8');
  expect(figures).toContain(
    "from '../../packages/router/src/vite/internal/ssg/island-manifest.ts'",
  );
  expect(figures).toContain('routeFromRelativePath(path)');
  // No private regex derivation may reappear.
  expect(figures).not.toMatch(/replace\(\/index\\\.html\$\//);
});

/**
 * S5-M03 guard: one documented gzip measurement rule for the Site figures.
 *
 * The architecture-doc figures are measured with `gzip -9 -c <file>` (the file
 * name rides in the gzip header). `node:zlib` over the same bytes produces a
 * DIFFERENT, though equally real, count. The doc figures must use the
 * documented rule for both checks and reports.
 */

test('gzip rule: measures exactly the documented `gzip -9 -c <file>` bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-gzip-measure-'));
  try {
    const file = join(dir, 'page.html');
    await writeFile(file, `<h1>${'open element '.repeat(200)}</h1>`);
    const expected = spawnSync('gzip', ['-9', '-c', file], { encoding: 'buffer' });
    expect(expected.status).toBe(0);
    expect(await gzip9FileBytes(file)).toBe(expected.stdout.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('gzip rule: the documented file measurement is not the in-process byte count', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-gzip-measure-'));
  try {
    const file = join(dir, 'figure.html');
    await writeFile(file, `<p>${'measured '.repeat(300)}</p>`);
    const bytes = await readFile(file);
    const documented = await gzip9FileBytes(file);
    const inProcess = gzipSync(bytes, { level: 9 }).length;
    // Same deflate payload, but the documented rule adds the original filename
    // (plus its NUL terminator) to the gzip header. Pinned here so nobody
    // "simplifies" the checker back onto the in-process count.
    expect(documented - inProcess).toBe(Buffer.byteLength(basename(file)) + 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
