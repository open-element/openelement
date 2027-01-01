import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledgerModuleSource, refreshHeroMetrics } from './site-metrics.ts';
import { EMPTY_SITE_METRICS } from './site-metrics-format.ts';
import { buildSiteScripts } from './site-scripts.ts';
import { LIT_QUOTE_CSS, LIT_QUOTE_CSS_URL } from './lit/lit-quote-css-asset.ts';
import { HERO_CSS, HERO_CSS_FILE, HERO_CSS_URL } from './hero-css-asset.ts';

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

async function filesWithExtension(dir, extension, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesWithExtension(path, extension, relative)));
    else if (entry.name.endsWith(extension)) files.push({ path, relative });
  }
  return files;
}

const finalizeHtml = async () => {
  // Vite emits the hashed scripts into the raw `dist/` build; the Router
  // public snapshot copies declared inputs, so install the same hashed assets
  // into the finalized deployment tree here (like 404.html and inlined DSD).
  for (const script of siteScripts) {
    const target = join(publicDir, script.file);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, script.code);
  }
  const litStyleTarget = join(publicDir, LIT_QUOTE_CSS_URL);
  await mkdir(join(litStyleTarget, '..'), { recursive: true });
  await writeFile(litStyleTarget, LIT_QUOTE_CSS);
  // Content-address the shadow stylesheet under /assets/* (immutable) and drop
  // the unhashed copy from the deployed snapshot.
  await mkdir(join(publicDir, 'assets'), { recursive: true });
  await writeFile(join(publicDir, HERO_CSS_FILE), HERO_CSS);
  await unlink(join(publicDir, 'assets/oe-hero-island.css')).catch(() => {});
  // Content-address the compiled document stylesheet and point every page at it.
  const siteCssPath = join(publicDir, 'site.css');
  let siteCss;
  try {
    siteCss = await readFile(siteCssPath, 'utf8');
  } catch {
    // The stylesheet is absent on non-document builds; nothing to rewrite.
  }
  let siteCssUrl;
  if (siteCss !== undefined) {
    const digest = createHash('sha256').update(siteCss).digest('hex').slice(0, 10);
    siteCssUrl = `/assets/site.${digest}.css`;
    await writeFile(join(publicDir, siteCssUrl.slice(1)), siteCss);
    await unlink(siteCssPath);
  }
  for (const { path } of await filesWithExtension(join(publicDir, 'client'), '.js')) {
    const source = await readFile(path, 'utf8');
    if (!source.includes('/assets/oe-hero-island.css')) continue;
    await writeFile(path, source.replaceAll('/assets/oe-hero-island.css', HERO_CSS_URL));
  }
  for (const { path } of await filesWithExtension(publicDir, '.html')) {
    const original = await readFile(path, 'utf8');
    let html = original.replaceAll('href="/assets/oe-hero-island.css"', `href="${HERO_CSS_URL}"`);
    if (siteCssUrl) {
      const oldTag = '<link rel="stylesheet" href="/site.css" />';
      if (html.includes(oldTag)) {
        const cssTag = `<link rel="stylesheet" href="${siteCssUrl}" />`;
        html = html.replace(oldTag, cssTag);
        const cssLine = `  ${cssTag}\n`;
        const prefMatch = /<script src="\/assets\/preference\.[a-f0-9]+\.js"><\/script>/.exec(html);
        if (prefMatch && html.indexOf(cssLine) < prefMatch.index) {
          html = html.replace(cssLine, '');
          html = html.replace(prefMatch[0], `${prefMatch[0]}\n  ${cssTag}`);
        }
      }
    }
    if (html !== original) await writeFile(path, html);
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
