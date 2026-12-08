/**
 * Unit tests for the report-only site-budget comparison (T10 R7).
 *
 * The measurement half needs a built tree (the CLI runs it); what this pins is
 * the comparison contract: the tolerance band, the over/ok decision, and the
 * shape of the report rows. A budget checker whose comparison is wrong is worse
 * than none, because it will be promoted to a gate later.
 */
import { expect, test } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateSiteBudget, type SiteBudgetMetrics } from './check-site-budget.ts';
import { SITE_BUDGET_REPORT_ONLY } from '../site-budget.ts';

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

const baseline: SiteBudgetMetrics = {
  htmlMedianBytes: SITE_BUDGET_REPORT_ONLY.htmlMedianKB * 1024,
  htmlMaxBytes: SITE_BUDGET_REPORT_ONLY.htmlMaxKB * 1024,
  htmlMaxRoute: '/reference',
  cssBytes: SITE_BUDGET_REPORT_ONLY.cssKB * 1024,
  fontBytes: SITE_BUDGET_REPORT_ONLY.fontKB * 1024,
  mediaBytes: SITE_BUDGET_REPORT_ONLY.mediaKB * 1024,
};

test('site budget: exactly at baseline is inside the band', () => {
  const rows = evaluateSiteBudget(baseline);
  expect(rows.length).toBe(5);
  for (const row of rows) {
    expect(row.over, `${row.dimension} at baseline must not be flagged`).toBe(false);
    // A zero baseline (the in-artifact media dimension) has no ratio to compare:
    // the row reports 0 and is never flagged.
    if (row.baseline === 0) expect(row.ratio).toBe(0);
    else expect(row.ratio).toBeCloseTo(1, 5);
  }
});

test('site budget: the +5% band is inclusive, beyond it is flagged', () => {
  const inside = evaluateSiteBudget({
    ...baseline,
    cssBytes: Math.floor(SITE_BUDGET_REPORT_ONLY.cssKB * 1024 * 1.05),
  });
  expect(inside.find((row) => row.dimension.startsWith('first-view'))?.over).toBe(false);

  const outside = evaluateSiteBudget({
    ...baseline,
    cssBytes: Math.ceil(SITE_BUDGET_REPORT_ONLY.cssKB * 1024 * 1.051),
  });
  const css = outside.find((row) => row.dimension.startsWith('first-view'));
  expect(css?.over).toBe(true);
  expect(css!.ratio).toBeGreaterThan(1.05);
});

test('site budget: a shrink is never flagged', () => {
  const rows = evaluateSiteBudget({
    ...baseline,
    htmlMaxBytes: Math.floor(SITE_BUDGET_REPORT_ONLY.htmlMaxKB * 512),
    fontBytes: 0,
  });
  expect(rows.some((row) => row.over)).toBe(false);
});

test('site budget: every report-only dimension has a row', () => {
  const rows = evaluateSiteBudget(baseline);
  const dimensions = rows.map((row) => row.dimension);
  expect(dimensions).toEqual([
    'html median (gzip)',
    'html max (gzip)',
    'first-view css (gzip)',
    'fonts (raw)',
    'page media (raw)',
  ]);
});

test('site budget CLI reports its actual mode and strict exit status', async () => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const dist = await mkdtemp(join(tmpdir(), 'oe-site-budget-'));
  try {
    const css = Array.from({ length: 2500 }, (_, n) =>
      createHash('sha256').update(String(n)).digest('hex'),
    ).join('');
    await writeFile(join(dist, 'index.html'), '<link rel="stylesheet" href="/large.css">');
    await writeFile(join(dist, 'large.css'), css);
    const script = new URL('./check-site-budget.ts', import.meta.url).pathname;
    const report = spawnSync(process.execPath, [script, '--dist', dist], { encoding: 'utf8' });
    const strict = spawnSync(process.execPath, [script, '--dist', dist, '--strict'], {
      encoding: 'utf8',
    });
    expect(report.status).toBe(0);
    expect(report.stdout).toContain('site budget (report-only)');
    expect(report.stdout).toContain('not a failure');
    expect(strict.status).toBe(1);
    expect(strict.stdout).toContain('site budget (strict)');
    expect(strict.stdout).not.toContain('not a failure');
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

test('site budget: output-path → route uses the one shared derivation (S5-09)', async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dist = await mkdtemp(join(tmpdir(), 'oe-site-budget-route-'));
  try {
    await writeFile(join(dist, 'index.html'), '<p>home</p>');
    await writeFile(join(dist, 'about.html'), '<p>about</p>');
    await mkdir(join(dist, 'guide', 'intro'), { recursive: true });
    // The largest page is a nested index page: the report route must drop the
    // implementation detail (`index.html`) exactly as routeFromRelativePath
    // does for the island manifests and the runtime preload projection.
    await writeFile(join(dist, 'guide', 'intro', 'index.html'), `<h1>${'intro '.repeat(400)}</h1>`);
    const { collectSiteBudget } = await import('./check-site-budget.ts');
    const metrics = await collectSiteBudget(dist);
    expect(metrics.htmlMaxRoute).toBe('/guide/intro');

    const canonicalRel = 'packages/router/src/vite/internal/ssg/island-manifest.ts';
    const canonical = await readFile(join(repoRoot, canonicalRel), 'utf8');
    expect(canonical).toContain('export function routeFromRelativePath');

    // Structural guard: the forward derivation (output-relative HTML path →
    // '/route') is ONE rule. Round 1 deleted the copy in the Site budget tool;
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
    const siteBudget = await readFile(new URL('./check-site-budget.ts', import.meta.url), 'utf8');
    expect(siteBudget).toContain(
      "from '../../packages/router/src/vite/internal/ssg/island-manifest.ts'",
    );
    expect(siteBudget).toContain('routeFromRelativePath(largest.rel)');
    // No private regex derivation may reappear.
    expect(siteBudget).not.toMatch(/replace\(\/index\\\.html\$\//);
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});
