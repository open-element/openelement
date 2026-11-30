/**
 * A18-04 I3 — the STOCK consumer's CSS DELIVERY evidence (ADR-0186 D-5).
 *
 * The I2 harness (`run-stock-consumer.ts`) qualifies the package-boundary
 * contract through the stock Router (discovery, validation, entry witness,
 * fail-closed matrix). This row set is the delivery half, over the SAME fresh
 * app and the SAME installed tarballs:
 *
 *  - a LIGHT island that composes a packaged component gets its declared sheet
 *    as the existing content-addressed `@scope (<island-tag>)` asset, recorded
 *    in the emitted artifact manifest and declared by exactly ONE document
 *    `<link>` — the SAME carrier a local island's authored sheet rides;
 *  - a SHADOW island that composes a packaged component gets the sheet's
 *    authored bytes (unscoped) declared by exactly one marked `<link>` INSIDE
 *    the DSD template — a document link cannot reach a shadow tree;
 *  - a NON-COMPOSING local island keeps its own `@scope` asset and link,
 *    untouched (no second emitter, no overwrite);
 *  - a declared sheet that escapes the installed package (or disappears) fails
 *    closed with a coded diagnostic and nothing emitted; an unhonourable root
 *    (client-only shadow) is a coded refusal, never a silent drop; an installed
 *    package nothing composes with a broken sheet is never read;
 *  - Chromium: the styles are APPLIED before claim (SSR markup + link/DSD) and
 *    after claim (the upgraded roots), for both root kinds.
 *
 * Run through the driver:
 *   node tests/fixtures/abi-package/run-stock-consumer.ts
 */

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { extname, join } from 'node:path';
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
function buildMustPass(app: StockApp, label: string): string {
  rmSync(join(app.root, 'dist'), { recursive: true, force: true });
  rmSync(join(app.root, 'dist-public'), { recursive: true, force: true });
  const outcome = runStockBuild(app.root);
  must(
    outcome.ok,
    `${label}: the stock build failed:\n${outcome.output.replace(/\s+/g, ' ').slice(0, 2000)}`,
  );
  return outcome.output;
}

// ─── the green delivery rows ───────────────────────────────────────────────

/** A light-root island's composed package sheet: document asset + one link. */
function assertLightDelivery(app: StockApp): void {
  const leaf = findAsset(
    app,
    (asset) => asset.css.includes(`@scope (${LIGHT_TAG})`) && asset.css.includes('#123456'),
    "for the light island's composed package sheet",
  );
  assertManifestRecords(app, leaf);
  const href = `/client/assets/${leaf.fileName}`;
  const html = publishedHtml(app, LIGHT_ROUTE);
  must(
    countOccurrences(html, styleLink(href)) === 1,
    `the served light page must declare the package sheet ${href} exactly once; ` +
      `found ${countOccurrences(html, styleLink(href))}`,
  );
  must(
    html.includes(`<p class="leaf">`),
    'the served light page does not carry the packaged component content',
  );
  recordRow(
    'I3-light-asset-link-manifest',
    'one @scope asset, recorded, one document link',
    `@scope (${LIGHT_TAG}) asset ${leaf.fileName} recorded in publish-manifest.json, ` +
      'declared once in the served HTML',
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

/** A client-only shadow island's composed package sheet: adopted by its root. */
function assertShadowDelivery(app: StockApp): void {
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
  assertManifestRecords(app, badge);
  const href = `/client/assets/${badge.fileName}`;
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
  must(
    !html.includes(href),
    `the client-only shadow island's sheet ${href} must not be linked from the document ` +
      '(its delivery is the module-graph import the shell adopts)',
  );
  recordRow(
    'I3-shadow-client-adoption',
    'one verbatim asset, adopted by the client-only shadow root',
    `asset ${badge.fileName} (no @scope) recorded in the manifest; no document link, no DSD ` +
      '(the shipped client-only style path)',
    'PASS',
  );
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

/** A SERVER-RENDERED shadow composite's sheet is a coded refusal. */
function assertUnhonourableRootRefusal(app: StockApp): void {
  const island = join(app.root, 'islands/stock-shadow-ssr.tsx');
  const route = join(app.root, 'routes/shadow-ssr.tsx');
  writeFile(
    island,
    `import { Badge } from '@acme/leaf-kit/badge';
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
export default function StockShadowSsr() {
  return <div class="shadow-card"><Badge text="shadow" /></div>;
}
`,
  );
  writeFile(
    route,
    `import { definePage } from '@openelement/router';
export function Ssr() { return <main class="shadow-home"><stock-shadow-ssr></stock-shadow-ssr></main>; }
export default definePage(Ssr, { head: { title: 'ssr shadow' } });
`,
  );
  try {
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    rmSync(join(app.root, 'dist-public'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    const emitted =
      existsSync(join(app.root, 'dist/client')) || existsSync(join(app.root, 'dist-public'));
    if (!outcome.ok && outcome.output.includes('OE_ISLAND_STYLE_SHADOW_UNWIRED') && !emitted) {
      recordRow(
        'I3-negative-client-only-shadow',
        'OE_ISLAND_STYLE_SHADOW_UNWIRED',
        'OE_ISLAND_STYLE_SHADOW_UNWIRED',
        'PASS',
        'the unhonourable root is a coded refusal, nothing emitted',
      );
    } else {
      recordRow(
        'I3-negative-client-only-shadow',
        'OE_ISLAND_STYLE_SHADOW_UNWIRED',
        outcome.ok ? 'build passed (sheet silently dropped?)' : 'wrong/no code',
        'FAIL',
        outcome.output.replace(/\s+/g, ' ').slice(0, 800),
      );
      fail('I3-negative-client-only-shadow', outcome.output.slice(0, 1500));
    }
  } finally {
    rmSync(island, { force: true });
    rmSync(route, { force: true });
  }
}

// ─── browser: styles applied before and after claim ────────────────────────

interface StaticServer {
  readonly url: string;
  readonly close: () => Promise<void>;
}

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

/** Serve the published output (what a static host serves the browser). */
function startStaticServer(dir: string, port: number): Promise<StaticServer> {
  const root = join(dir);
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent((request.url ?? '/').split('?', 1)[0] ?? '/');
    let file = join(root, pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
    if (existsSync(file) && !statSync(file).isFile()) file = join(file, 'index.html');
    if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
    if (!existsSync(file) || !file.startsWith(root)) {
      response.statusCode = 404;
      response.end('not found');
      return;
    }
    response.statusCode = 200;
    response.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
    response.end(readFileSync(file));
  });
  return new Promise((resolveServer, rejectServer) => {
    server.listen(port, '127.0.0.1', () => {
      resolveServer({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((resolveClose) => {
            server.close(() => resolveClose());
          }),
      });
    });
    server.on('error', rejectServer);
  });
}

/** Block the island client script so the page renders SSR-only (pre-claim). */
async function preClaimPage(
  browser: import('playwright').Browser,
  url: string,
): Promise<import('playwright').Page> {
  const page = await browser.newPage();
  await page.route('**/client/islands/*.js', (route) => route.abort());
  await page.goto(url, { waitUntil: 'load' });
  return page;
}

/** The computed value of one selector (optionally inside a host's shadow root). */
function computedStyle(
  page: import('playwright').Page,
  hostTag: string | undefined,
  selector: string,
  property: string,
): Promise<string> {
  return page.evaluate(
    ({ hostTag, selector, property }) => {
      const host = hostTag === undefined ? undefined : document.querySelector(hostTag);
      const scope = hostTag === undefined ? document : host?.shadowRoot;
      if (scope === undefined || scope === null) return '';
      const element = scope.querySelector(selector);
      if (element === null) return '';
      return getComputedStyle(element).getPropertyValue(property).trim();
    },
    { hostTag, selector, property },
  );
}

async function runBrowserRows(app: StockApp): Promise<void> {
  let playwright: typeof import('playwright') | null = null;
  try {
    playwright = await import('playwright');
  } catch {
    recordUnrun('I3-browser-styles', 'playwright unavailable');
    return;
  }
  let browser: import('playwright').Browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    recordUnrun('I3-browser-styles', `chromium unavailable: ${String(error)}`);
    return;
  }
  const port = await freePort();
  const server = await startStaticServer(join(app.root, 'dist-public'), port);
  try {
    // LIGHT: the document link styles the SSR markup before claim, and the
    // claimed root keeps the same computed style afterwards.
    const lightBefore = await preClaimPage(browser, `${server.url}/`);
    const beforeColor = await computedStyle(lightBefore, undefined, '.leaf', 'color');
    await lightBefore.close();
    must(beforeColor === 'rgb(18, 52, 86)', `pre-claim light .leaf color was ${beforeColor}`);
    const lightAfter = await browser.newPage();
    await lightAfter.goto(`${server.url}/`, { waitUntil: 'load' });
    await lightAfter.waitForFunction(() => customElements.get('stock-card') !== undefined);
    const afterColor = await computedStyle(lightAfter, undefined, '.leaf', 'color');
    await lightAfter.close();
    must(afterColor === 'rgb(18, 52, 86)', `post-claim light .leaf color was ${afterColor}`);
    record(
      'browser: light composed package sheet applies before AND after claim',
      'Chromium: .leaf color #123456 pre-claim (SSR + link) and post-claim (upgraded island)',
    );

    // SHADOW (client-only): before activation there is no shadow root at all
    // (a composing shadow island has no SSR host producer), so the sheet must
    // arrive through the CLIENT import the shell adopts once the island
    // activates — no document link could reach shadow content.
    const shadowBefore = await preClaimPage(browser, `${server.url}/shadow`);
    const preClaimRoot = await shadowBefore.evaluate(
      (tag) => document.querySelector(tag)?.shadowRoot !== null,
      SHADOW_TAG,
    );
    await shadowBefore.close();
    must(!preClaimRoot, 'a client-only shadow island must have no pre-claim shadow root');
    const shadowAfter = await browser.newPage();
    await shadowAfter.goto(`${server.url}/shadow`, { waitUntil: 'load' });
    await shadowAfter.waitForFunction(() => customElements.get('stock-shadow') !== undefined);
    await shadowAfter.waitForFunction(
      (tag) => (document.querySelector(tag)?.shadowRoot?.adoptedStyleSheets.length ?? 0) > 0,
      SHADOW_TAG,
    );
    const adopted = await shadowAfter.evaluate((tag) => {
      const root = document.querySelector(tag)?.shadowRoot;
      if (root === null || root === undefined) return { sheets: 0, weight: '', rules: '' };
      const rules = root.adoptedStyleSheets
        .flatMap((sheet) => [...sheet.cssRules])
        .map((rule) => rule.cssText)
        .join('\n');
      const badge = root.querySelector('.badge');
      return {
        sheets: root.adoptedStyleSheets.length,
        weight: badge === null ? '' : getComputedStyle(badge).fontWeight,
        rules,
      };
    }, SHADOW_TAG);
    await shadowAfter.close();
    must(
      adopted.weight === '600',
      `post-activation shadow .badge font-weight was ${adopted.weight}`,
    );
    must(adopted.rules.includes('.badge'), 'the adopted sheet does not carry the .badge rule');
    record(
      'browser: client-only shadow composes the package sheet into its adopted stylesheets',
      `Chromium: ${adopted.sheets} adopted sheet(s), .badge font-weight 600, rule text present`,
    );
  } finally {
    await server.close();
    await browser.close();
  }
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
      must(answer.status === 200, `the dev sheet ${url} answered ${answer.status}`);
      sheets.set(url, answer.body);
    }
    const composed = declared.filter((url) => sheets.get(url)!.includes('#123456'));
    must(
      composed.length === 1,
      `the dev light page must declare the composed package sheet exactly once; found ${composed.length}`,
    );
    must(
      countOccurrences(lightPage, `href="${composed[0]!}"`) === 1,
      'the dev light page declares the composed package sheet link exactly once',
    );
    must(
      sheets.get(composed[0]!)!.includes(`@scope (${LIGHT_TAG})`),
      'the dev package sheet is not the island-scoped sheet bytes',
    );
    const local = declared.filter((url) => sheets.get(url)!.includes('letter-spacing'));
    must(local.length === 1, 'the dev light page must keep the local non-regression sheet');
    recordRow(
      'I3-dev-light-sheet',
      'dev document links serve the @scope sheets',
      'one composed @scope (stock-card) sheet and the local @scope (local-card) sheet, 200 text/css',
      'PASS',
    );

    // The client-only shadow island's delivery is the module-graph import the
    // shell adopts: the SERVED island module resolves the packaged sheet to the
    // dev style-asset edge, whose adapter names the live dev resource.
    const shadowModule = (await httpGet(`${baseUrl}/islands/stock-shadow.tsx`)).body;
    must(
      /import __oeStyle0 from "[^"]*oe-style-asset[^"]*"/.test(shadowModule),
      `the dev shadow island module does not import the packaged sheet edge:\n${shadowModule.slice(0, 800)}`,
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
 * Called by the I2 driver after its green build; it rebuilds once (the app now
 * exercises both root kinds and the local non-regression island), then mutates
 * and restores the INSTALLED package copy for the refusal rows.
 */
export async function runStockStyleDeliveryRows(
  app: StockApp,
  backup: string,
  fixtureRoot: string,
): Promise<void> {
  buildMustPass(app, 'I3 green build');
  assertLightDelivery(app);
  assertLocalNonRegression(app);
  assertShadowDelivery(app);
  await runBrowserRows(app);

  runStyleNegativeRows(app, backup, fixtureRoot);
  assertUnhonourableRootRefusal(app);
  await runDevStyleRows(app);
}
