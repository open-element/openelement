import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ledgerModuleSource, refreshHeroMetrics } from './site-metrics.ts';
import { EMPTY_SITE_METRICS } from './site-metrics-format.ts';
import { inlineDsdStyles } from './inline-dsd-styles.ts';

const root = new URL('../', import.meta.url);
const metricsPath = new URL('./.openElement/site-metrics.json', import.meta.url);
const ledgerPath = new URL('./.openElement/beta3-ledger.ts', import.meta.url);
const builtMetricsPath = new URL('./dist-public/oe-site-metrics.json', import.meta.url);

const build = () =>
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)),
      'build',
      '--config',
      'vite.beta3.config.ts',
    ],
    { cwd: root, stdio: 'inherit' },
  );

const finalizeHtml = async () => {
  await inlineDsdStyles(fileURLToPath(new URL('./dist-public/', import.meta.url)));
  await refreshHeroMetrics(fileURLToPath(new URL('./dist-public/', import.meta.url)));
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
build();
await finalizeHtml();
const first = await readMetrics(builtMetricsPath);
assert.ok(first, 'The first build did not write oe-site-metrics.json');
await writeFile(metricsPath, JSON.stringify(first, null, 2) + '\n');
await writeFile(ledgerPath, ledgerModuleSource(first));
build();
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
// Keep the deployment locations used by the site workflow and static server.
for (const directory of ['dist', 'dist-public']) {
  const destination = new URL('../' + directory, import.meta.url);
  await rm(destination, { recursive: true, force: true });
  await cp(new URL('./' + directory, import.meta.url), destination, { recursive: true });
}
console.log('Verified homepage measurements', final.homepage);
console.log(
  'Measured island chunks:',
  final.islands.map((island) => `${island.tag}=${island.rawBytes}B`).join(' '),
);
console.log(
  'Measured lane closures:',
  `element=${final.lanes.element.closureRawBytes}B lit=${final.lanes.lit.closureRawBytes}B`,
);
