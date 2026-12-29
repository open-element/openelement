import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledgerModuleSource, refreshHeroMetrics } from './site-metrics.ts';
import { EMPTY_SITE_METRICS } from './site-metrics-format.ts';
import { inlineDsdStyles } from './inline-dsd-styles.ts';
import { chromeFooterHtml, chromeHeaderHtml } from './site-html.ts';
import { buildSiteScripts, siteScriptTags } from './site-scripts.ts';

const root = new URL('./', import.meta.url);
const siteScripts = buildSiteScripts();
const metricsPath = new URL('./.openElement/site-metrics.json', import.meta.url);
const ledgerPath = new URL('./.openElement/site-ledger.ts', import.meta.url);
const builtMetricsPath = new URL('./dist-public/oe-site-metrics.json', import.meta.url);
const publicDir = fileURLToPath(new URL('./dist-public/', import.meta.url));

/**
 * The build ledger is created before the DSD CSS inlining pass. Refresh the
 * document byte measurements afterwards so the published ledger describes the
 * bytes actually on disk (the same build the pages and metrics describe).
 */
const refreshLedgerHtml = async (outDir) => {
  const file = join(outDir, 'oe-ledger.json');
  let ledger;
  try {
    ledger = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return;
  }
  if (!Array.isArray(ledger.pages)) return;
  for (const page of ledger.pages) {
    const relative =
      page.path === '/' ? 'index.html' : String(page.path).replace(/^\//, '') + '/index.html';
    try {
      const html = await readFile(join(outDir, relative));
      page.htmlBytes = html.byteLength;
      page.htmlGzipBytes = gzipSync(html).length;
    } catch {
      // Error pages and other non-page artifacts are not in the page ledger.
    }
  }
  await writeFile(file, JSON.stringify(ledger, null, 2) + '\n');
};

const build = (env = process.env) =>
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('./node_modules/vite/bin/vite.js', import.meta.url)),
      'build',
      '--config',
      'vite.config.ts',
    ],
    { cwd: root, stdio: 'inherit', env },
  );

const finalizeHtml = async () => {
  await inlineDsdStyles(publicDir);
  // The error document is a host-level convention, not a page route: install
  // it after the remembered-page pass so it never enters the ledger, sitemap
  // or page manifests. Cloudflare Pages serves a top-level 404.html with
  // status 404 instead of its single-page-application fallback.
  const notFoundSource = fileURLToPath(new URL('./not-found.html', import.meta.url));
  const notFoundTarget = join(publicDir, '404.html');
  await cp(notFoundSource, notFoundTarget);
  // The error document shares the site's real chrome (brand, Docs/Blog nav,
  // and the right-side order locale → search → theme controls → GitHub →
  // native mobile menu, plus the footer). Injecting the same builders here
  // keeps 404 visually identical to every other page.
  const notFoundTemplate = await readFile(notFoundTarget, 'utf8');
  const notFoundHtml = notFoundTemplate
    .replace('<!--OE_HEADER-->', chromeHeaderHtml('en', '/404', '/zh/'))
    .replace('<!--OE_FOOTER-->', chromeFooterHtml('en'))
    .replace('<!--OE_SCRIPTS-->', siteScriptTags(siteScripts));
  await writeFile(notFoundTarget, notFoundHtml);
  // Vite emits the hashed scripts into the raw `dist/` build; the Router
  // public snapshot copies declared inputs, so install the same hashed assets
  // into the finalized deployment tree here (like 404.html and inlined DSD).
  for (const script of siteScripts) {
    const target = join(publicDir, script.file);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, script.code);
  }
  await refreshHeroMetrics(publicDir);
  await refreshLedgerHtml(publicDir);
};

const readMetrics = async (path) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return undefined;
  }
};
const stable = (metrics) => ({
  homepage: metrics.homepage,
  homepageZh: metrics.homepageZh,
  highlights: metrics.highlights,
  islands: metrics.islands,
  lanes: metrics.lanes,
  hero: metrics.hero,
});

// Pass 1 renders the last build's measured values (or zeros on a clean tree);
// pass 2 renders the values measured from pass 1. The measured facts must not
// change between passes, so the published HTML and its ledger describe the
// exact same build.
const previous = await readMetrics(metricsPath);
await mkdir(new URL('./.openElement/', import.meta.url), { recursive: true });
await writeFile(ledgerPath, ledgerModuleSource(previous ?? EMPTY_SITE_METRICS));
// Pass 1 renders the previous measured ledger; Pagefind indexes only the
// final pass's finished tree.
build({ ...process.env, OE_SITE_SKIP_INDEX: '1' });
await finalizeHtml();
const first = await readMetrics(builtMetricsPath);
assert.ok(first, 'The first build did not write oe-site-metrics.json');
await writeFile(metricsPath, JSON.stringify(first, null, 2) + '\n');
await writeFile(ledgerPath, ledgerModuleSource(first));
const finalBuildEnv = { ...process.env };
delete finalBuildEnv.OE_SITE_SKIP_INDEX;
build(finalBuildEnv);
await finalizeHtml();
const final = await readMetrics(builtMetricsPath);
assert.ok(final, 'The second build did not write oe-site-metrics.json');
assert.deepEqual(
  stable(final),
  stable(first),
  'Homepage measurements changed during the second build',
);
assert.ok(final.homepage.javascriptBytes > 0, 'Homepage JavaScript was not measured');
assert.ok(
  final.islands.some((island) => island.tag === 'oe-hero-island' && island.rawBytes > 0),
  'The hero island chunk was not measured',
);
assert.ok(
  final.lanes.element.closureRawBytes > 0 && final.lanes.lit.closureRawBytes > 0,
  'The two lane closures were not measured',
);
assert.ok(final.hero.en.hostHtml.includes('<oe-hero-island'), 'Hero host markup was not captured');
assert.ok(
  final.hero.en.dsdHtml.includes('shadowrootmode="open"'),
  'Hero DSD template was not captured',
);
// `dist` is the raw Vite/Router build workspace; `dist-public` is the verified
// public snapshot for deployment (Cloudflare Pages). The post-pass finalizes
// `dist-public` in place, so there is no second deployment mirror to maintain.
console.log('Verified homepage measurements', final.homepage);
console.log(
  'Measured island chunks:',
  final.islands.map((island) => `${island.tag}=${island.rawBytes}B`).join(' '),
);
console.log(
  'Measured lane closures:',
  `element=${final.lanes.element.closureRawBytes}B lit=${final.lanes.lit.closureRawBytes}B`,
);
