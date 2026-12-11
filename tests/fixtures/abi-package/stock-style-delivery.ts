/**
 * A18-04 I3 — the STOCK consumer's CSS DELIVERY evidence (ADR-0186 D-5).
 *
 * The I2 harness (`run-stock-consumer.ts`) qualifies the package-boundary
 * contract through the stock Router (discovery, validation, entry witness,
 * fail-closed matrix). This row set is the delivery half, over the SAME fresh
 * app and the SAME installed tarballs:
 *
 *  - a LIGHT island gets its package sheets as content-addressed
 *    `@scope (<island-tag>)` assets, recorded in the artifact manifest and
 *    declared by document `<link>`s in authored order;
 *  - a CLIENT-ONLY SHADOW island adopts the unscoped package sheets in
 *    authored order alongside its local sheet;
 *  - a NON-COMPOSING local island keeps its own `@scope` asset and link,
 *    untouched (no second emitter, no overwrite);
 *  - a declared sheet that escapes the installed package (or disappears) fails
 *    closed with a coded diagnostic and nothing emitted; an unhonourable root
 *    (server-rendered shadow host with no producer) is a coded refusal; an installed
 *    package nothing composes with a broken sheet is never read;
 *  - SERVER-RENDERED open and closed SHADOW hosts keep their two ordered DSD links through claim;
 *  - Chromium: the later package sheet wins before and after light-root claim
 *    and after client-only shadow activation.
 *
 * Run through the driver:
 *   node tests/fixtures/abi-package/run-stock-consumer.ts
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import {
  fail,
  freePort,
  httpGet,
  leafRow,
  listFiles,
  mutateInstalledPackage,
  must,
  readJson,
  record,
  recordRow,
  recordUnrun,
  restoreInstalledPackage,
  runStockBuild,
  startDevServer,
  waitFor,
  writeFile,
  type StockApp,
} from './stock-consumer-support.ts';
import { runStockShadowSsrRows } from './stock-shadow-ssr.ts';

/** The fixture app's page routes the style rows assert on. */
const LIGHT_ROUTE = 'index.html';
const SHADOW_ROUTE = 'shadow/index.html';
/** The consuming islands (their tags are the light-root `@scope` identities). */
const LIGHT_TAG = 'stock-card';
const SHADOW_TAG = 'stock-shadow';
const LOCAL_TAG = 'local-card';

interface StyleAsset {
  /** The emitted file name under `dist/client/assets` (`<hash>.css`). */
  readonly fileName: string;
  /** The asset's bytes. */
  readonly css: string;
  /** SHA-256 hex of those bytes. */
  readonly sha256: string;
}

/** The emitted authored-style assets of a built app (client build output). */
function styleAssets(app: StockApp): StyleAsset[] {
  const dir = join(app.root, 'dist/client/assets');
  if (!existsSync(dir)) return [];
  return listFiles(dir)
    .filter((file) => file.endsWith('.css'))
    .map((file) => {
      const css = readFileSync(file, 'utf8');
      return {
        fileName: file.slice(dir.length + 1),
        css,
        sha256: sha256Hex(css),
      };
    });
}

function sha256Hex(text: string): string {
  // Node's crypto is imported lazily: this row set runs in the harness process
  // where the build output is the only byte source.
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The ONE emitted asset matching `match`, or a hard failure naming the pool. */
function findAsset(
  app: StockApp,
  match: (asset: StyleAsset) => boolean,
  label: string,
): StyleAsset {
  const matches = styleAssets(app).filter(match);
  must(
    matches.length === 1,
    `expected exactly one emitted stylesheet ${label}, found ${matches.length} of ` +
      `${styleAssets(app).length} asset(s): ` +
      styleAssets(app)
        .map((asset) => asset.fileName)
        .join(', '),
  );
  return matches[0]!;
}

/** The publish manifest's file rows (the durable record of the served assets). */
function publishManifest(app: StockApp): {
  readonly files: ReadonlyArray<{ path: string; size: number; sha256: string }>;
} {
  const file = join(app.root, 'dist/publish-manifest.json');
  must(existsSync(file), 'the build emitted no publish manifest');
  return readJson(file);
}

/** A page's published HTML (what a static host serves). */
function publishedHtml(app: StockApp, page: string): string {
  const file = join(app.root, 'dist-public', page);
  must(existsSync(file), `the build published no ${page}`);
  return readFileSync(file, 'utf8');
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The marked component-sheet link a page declares for one asset URL. */
function styleLink(href: string): string {
  return `<link rel="stylesheet" href="${href}" data-oe-static-styles />`;
}

/** Assert one emitted asset is content-addressed and recorded by the manifest. */
function assertManifestRecords(app: StockApp, asset: StyleAsset): void {
  must(
    asset.fileName === `${asset.sha256.slice(0, 12)}.css`,
    `the emitted asset ${asset.fileName} is not content-addressed (sha256 ${asset.sha256})`,
  );
  const row = publishManifest(app).files.find(
    (entry) => entry.path === `client/assets/${asset.fileName}`,
  );
  must(row !== undefined, `the publish manifest records no client/assets/${asset.fileName} entry`);
  must(row!.sha256 === asset.sha256, 'the publish manifest sha256 disagrees with the asset bytes');
}

/** Run one stock build from the current installed package copy. */
function buildMustPass(app: StockApp, label: string, args: string[] = []): string {
  rmSync(join(app.root, 'dist'), { recursive: true, force: true });
  rmSync(join(app.root, 'dist-public'), { recursive: true, force: true });
  const outcome = runStockBuild(app.root, args);
  must(
    outcome.ok,
    `${label}: the stock build failed:\n${outcome.output.replace(/\s+/g, ' ').slice(0, 2000)}`,
  );
  return outcome.stderr;
}

/** Compatible manifest and module updates still need to publish their changed CSS bytes. */
export function assertStyleRepair(app: StockApp, args: string[]): string {
  const target = { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile };
  mutateInstalledPackage(target, (mutate) => {
    mutate.manifest((manifest) => {
      manifest.futureOptionalField = { introducedBy: 'a future producer' };
      const row = leafRow(manifest);
      must(Array.isArray(row.classCandidates), 'the packaged Leaf has no class candidates');
      row.classCandidates.push('leaf-compact');
    });
    mutate.moduleText((source) => `for (const Leaf__mount of []) {}\n${source}`);
  });
  writeFile(app.leafStyleFile, '.leaf { color: #214365; }\n');
  const stderr = buildMustPass(app, 'compatible package updates', args);
  const updated = findAsset(
    app,
    (asset) => asset.css.includes(`@scope (${LIGHT_TAG})`) && asset.css.includes('#214365'),
    'updated Leaf',
  );
  assertManifestRecords(app, updated);
  const assetUrl = `/client/assets/${updated.fileName}`;
  must(
    readFileSync(join(app.root, 'dist-public', assetUrl), 'utf8') === updated.css &&
      publishedHtml(app, LIGHT_ROUTE).includes(styleLink(assetUrl)),
    'the repaired stylesheet must be served and linked by the published page',
  );
  record(
    'Packed CSS repair',
    'restored the missing stylesheet and verified the changed CSS reached the publish manifest',
  );
  return stderr;
}

// ─── the green delivery rows ───────────────────────────────────────────────

/** The light root receives both package sheets in authored order. */
function assertLightDelivery(app: StockApp): void {
  const base = findAsset(
    app,
    (asset) => asset.css.includes(`@scope (${LIGHT_TAG})`) && asset.css.includes('#765432'),
    "for the light island's package base sheet",
  );
  const leaf = findAsset(
    app,
    (asset) => asset.css.includes(`@scope (${LIGHT_TAG})`) && asset.css.includes('#123456'),
    "for the light island's composed package sheet",
  );
  const links = [base, leaf].map((asset) => {
    assertManifestRecords(app, asset);
    return styleLink(`/client/assets/${asset.fileName}`);
  });
  const html = publishedHtml(app, LIGHT_ROUTE);
  for (const link of links) {
    must(countOccurrences(html, link) === 1, `the served light page must declare ${link} once`);
  }
  must(
    html.indexOf(links[0]!) < html.indexOf(links[1]!),
    'the light links changed CSS import order',
  );
  must(
    html.includes(`<p class="leaf">`),
    'the served light page does not carry the packaged component content',
  );
  recordRow(
    'I3-light-asset-link-manifest',
    'two @scope assets recorded and linked in authored order',
    `@scope (${LIGHT_TAG}) assets ${base.fileName} and ${leaf.fileName} linked in order`,
    'PASS',
  );
}

/** A non-composing local island's authored sheet stays its own delivery. */
function assertLocalNonRegression(app: StockApp): void {
  const local = findAsset(
    app,
    (asset) => asset.css.includes(`@scope (${LOCAL_TAG})`) && asset.css.includes('letter-spacing'),
    'for the non-composing local island',
  );
  const leaf = findAsset(
    app,
    (asset) => asset.css.includes(`@scope (${LIGHT_TAG})`) && asset.css.includes('#123456'),
    "for the light island's composed package sheet",
  );
  assertManifestRecords(app, local);
  must(
    local.sha256 !== leaf.sha256 && local.fileName !== leaf.fileName,
    'the local sheet and the package sheet collapsed into one asset',
  );
  must(
    !local.css.includes('#123456') && !leaf.css.includes('letter-spacing'),
    'the local sheet and the package sheet were mixed into one asset',
  );
  const html = publishedHtml(app, LIGHT_ROUTE);
  for (const asset of [local, leaf]) {
    const href = `/client/assets/${asset.fileName}`;
    must(
      countOccurrences(html, styleLink(href)) === 1,
      `the served light page must declare ${href} exactly once`,
    );
  }
  recordRow(
    'I3-local-non-regression',
    'local @scope asset + link unchanged',
    `local ${local.fileName} and package ${leaf.fileName} are independent content-addressed ` +
      'assets, each declared once',
    'PASS',
  );
}

/** The client-only shadow root receives both package sheets without document links. */
function assertShadowDelivery(app: StockApp, mode: 'open' | 'closed'): void {
  const base = findAsset(
    app,
    (asset) => !asset.css.includes('@scope') && /font-weight:\s*500\b/.test(asset.css),
    "for the shadow island's package base sheet",
  );
  const badge = findAsset(
    app,
    (asset) => asset.css.includes('font-weight') && asset.css.includes('600'),
    "for the shadow island's composed package sheet",
  );
  must(
    !badge.css.includes('@scope'),
    `the shadow sheet ${badge.fileName} must ship the authored bytes verbatim (no @scope), got: ` +
      badge.css,
  );
  const html = publishedHtml(app, SHADOW_ROUTE);
  must(
    html.includes(`<${SHADOW_TAG}`),
    'the served shadow page does not carry the island host tag',
  );
  // A composing shadow island has no compiler-proven SSR host producer, so it
  // is CLIENT-ONLY: no DSD template, and by design no document link (a document
  // resource cannot reach shadow content). The delivery is the client import.
  must(
    !html.includes('shadowrootmode'),
    'a client-only shadow island must not ship a declarative shadow root',
  );
  for (const asset of [base, badge]) {
    assertManifestRecords(app, asset);
    const href = `/client/assets/${asset.fileName}`;
    must(!html.includes(href), `the client-only shadow island linked ${href} from the document`);
  }
  recordRow(
    mode === 'open' ? 'I3-shadow-client-adoption' : 'I3-closed-shadow-client-build',
    `two unscoped assets for a client-only ${mode} shadow root`,
    `assets ${base.fileName} and ${badge.fileName} recorded in the manifest for client imports`,
    'PASS',
  );
}

/** Exercise the same package imports through the closed-root production asset join. */
function buildClosedShadow(app: StockApp): void {
  const island = join(app.root, 'islands', `${SHADOW_TAG}.tsx`);
  const openSource = readFileSync(island, 'utf8');
  const closedSource = openSource.replace("root: 'shadow'", "root: 'closed'");
  must(closedSource !== openSource, 'the stock island did not declare an open shadow root');
  try {
    writeFile(island, closedSource);
    buildMustPass(app, 'I3 client-only closed shadow build');
    assertShadowDelivery(app, 'closed');
  } finally {
    writeFile(island, openSource);
  }
}

// ─── coded refusals + reachability ─────────────────────────────────────────

interface NegativeRow {
  readonly id: string;
  readonly expected: string;
  readonly mutate: () => void;
  readonly skip?: boolean;
}

function styleNegativeRows(app: StockApp, fixtureRoot: string): NegativeRow[] {
  const target = { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile };
  const unusedRoot = join(app.root, 'node_modules/@bad/unused-kit');
  return [
    {
      id: 'I3-negative-style-escape',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        // A `./../…` spelling is not a package-relative sheet: the manifest
        // contract refuses it before any file is resolved (no escape ever
        // reaches the style pipeline).
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).styles = ['./../escape.css'];
          });
        });
      },
    },
    {
      id: 'I3-negative-style-symlink-escape',
      expected: 'OE_PACKAGE_COMPONENT_STYLES_MISSING',
      // Creating a symlink needs privileges Windows does not grant by default;
      // the manifest-spelling escape row above is the platform-neutral one.
      skip: process.platform === 'win32',
      mutate: () => {
        // The specifier is legal; the shipped FILE resolves outside the package.
        const shipped = join(app.leafKitRoot, 'styles/leaf.css');
        rmSync(shipped, { force: true });
        writeFile(join(app.root, 'escape.css'), '.leaf { color: red; }');
        symlinkSync('../../../../escape.css', shipped);
      },
    },
    {
      id: 'I3-unused-bad-sheet',
      expected: '',
      mutate: () => {
        // Installed but never composed: its manifest is valid-looking and its
        // declared sheet is missing. Nothing reads it, so nothing fails.
        rmSync(unusedRoot, { recursive: true, force: true });
        cpSync(fixtureRoot, unusedRoot, { recursive: true });
        const manifestFile = join(unusedRoot, 'dist/manifest.js');
        writeFile(
          manifestFile,
          readFileSync(manifestFile, 'utf8').replaceAll('@acme/leaf-kit', '@bad/unused-kit'),
        );
        const packageJsonFile = join(unusedRoot, 'package.json');
        writeFile(
          packageJsonFile,
          readFileSync(packageJsonFile, 'utf8').replaceAll('@acme/leaf-kit', '@bad/unused-kit'),
        );
        rmSync(join(unusedRoot, 'styles/leaf.css'), { force: true });
        rmSync(join(unusedRoot, 'styles/badge.css'), { force: true });
      },
    },
  ];
}

function runStyleNegativeRows(app: StockApp, backup: string, fixtureRoot: string): void {
  for (const row of styleNegativeRows(app, fixtureRoot)) {
    restoreInstalledPackage(app, backup);
    if (row.skip) {
      recordUnrun(row.id, `not runnable on ${process.platform}`);
      continue;
    }
    const control = runStockBuild(app.root);
    if (!control.ok) {
      recordRow(row.id, row.expected, 'green control failed', 'FAIL');
      fail(
        row.id,
        `the un-mutated installed copy did not build:\n${control.output.slice(0, 1500)}`,
      );
    }
    row.mutate();
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    rmSync(join(app.root, 'dist-public'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    if (row.expected === '') {
      if (!outcome.ok) {
        recordRow(row.id, 'build passes', 'build failed', 'FAIL');
        fail(row.id, `an uncomposed broken-sheet package failed the build:\n${outcome.output}`);
      }
      recordRow(row.id, 'build passes', 'build passes', 'PASS', 'never composed, never read');
      rmSync(join(app.root, 'node_modules/@bad'), { recursive: true, force: true });
      continue;
    }
    const emitted =
      existsSync(join(app.root, 'dist/client')) || existsSync(join(app.root, 'dist-public'));
    if (!outcome.ok && outcome.output.includes(row.expected) && !emitted) {
      recordRow(row.id, row.expected, row.expected, 'PASS', 'build failed, nothing emitted');
    } else {
      recordRow(
        row.id,
        row.expected,
        outcome.ok ? 'build passed' : 'wrong/no code',
        'FAIL',
        outcome.output.replace(/\s+/g, ' ').slice(0, 600),
      );
      fail(row.id, `expected ${row.expected}; output: ${outcome.output.slice(0, 1500)}`);
    }
    rmSync(join(app.root, 'node_modules/@bad'), { recursive: true, force: true });
  }
  restoreInstalledPackage(app, backup);
}

// ─── dev server delivery ───────────────────────────────────────────────────

/** Every dev authored-css URL a dev page declares. */
function devStyleUrls(html: string): string[] {
  return [...html.matchAll(/href="([^"]*\.openElement\/authored-css\.[0-9a-f]{16}\.css)"/g)].map(
    (match) => match[1]!,
  );
}

async function runDevStyleRows(app: StockApp): Promise<void> {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = startDevServer(app.root, port);
  try {
    await waitFor(
      'the dev server to answer /',
      async () => (await httpGet(`${baseUrl}/`)).status === 200,
      90_000,
    );
    const lightPage = (await httpGet(`${baseUrl}/`)).body;
    const declared = devStyleUrls(lightPage);
    const sheets = new Map<string, string>();
    for (const url of declared) {
      const answer = await httpGet(`${baseUrl}${url}`);
      must(
        answer.status === 200,
        'the dev server must serve the declared stylesheet',
        () => `the dev sheet ${url} answered ${answer.status}`,
      );
      sheets.set(url, answer.body);
    }
    const composed = declared.filter((url) => sheets.get(url)!.includes('#123456'));
    must(
      composed.length === 1,
      'the dev light page must declare the composed package sheet exactly once',
      () => `found ${composed.length} dev stylesheet links containing the package marker`,
    );
    must(
      countOccurrences(lightPage, `href="${composed[0]!}"`) === 1,
      'the dev light page declares the composed package sheet link exactly once',
    );
    must(
      sheets.get(composed[0]!)!.includes(`@scope (${LIGHT_TAG})`),
      'the dev package sheet is not the island-scoped sheet bytes',
    );
    const base = declared.filter((url) => sheets.get(url)!.includes('#765432'));
    must(
      base.length === 1 && declared.indexOf(base[0]!) < declared.indexOf(composed[0]!),
      'the dev light links changed CSS import order',
    );
    const local = declared.filter((url) => sheets.get(url)!.includes('letter-spacing'));
    must(local.length === 1, 'the dev light page must keep the local non-regression sheet');
    recordRow(
      'I3-dev-light-sheet',
      'dev document links serve the @scope sheets',
      'two composed @scope (stock-card) sheets in order and the local @scope (local-card) sheet',
      'PASS',
    );

    // The client-only shadow island's delivery is the module-graph import the
    // shell adopts: the SERVED island module resolves the packaged sheet to the
    // dev style-asset edge, whose adapter names the live dev resource.
    const shadowModule = (await httpGet(`${baseUrl}/islands/stock-shadow.tsx`)).body;
    must(
      /import __oeStyle0 from "[^"]*oe-style-asset[^"]*"/.test(shadowModule),
      'the dev shadow island module does not import the packaged sheet edge',
      () => shadowModule.slice(0, 800),
    );
    recordRow(
      'I3-dev-shadow-client-import',
      'dev island module imports the package sheet edge',
      'the served stock-shadow module carries a style-asset adapter import for badge.css',
      'PASS',
    );
  } finally {
    await server.stop();
  }
}

// ─── the row set entry point ───────────────────────────────────────────────

/**
 * Run the I3 delivery row set over the already-installed stock consumer app.
 *
 * Check the green build first, then mutate and restore the installed package
 * for the refusal rows.
 */
export async function runStockStyleDeliveryRows(
  app: StockApp,
  backup: string,
  fixtureRoot: string,
): Promise<void> {
  assertLightDelivery(app);
  assertLocalNonRegression(app);
  assertShadowDelivery(app, 'open');
  buildClosedShadow(app);

  runStyleNegativeRows(app, backup, fixtureRoot);
  await runStockShadowSsrRows(app);
  await runDevStyleRows(app);
}
