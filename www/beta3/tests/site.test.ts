import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';

const output = fileURLToPath(new URL('../../dist-public/', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(join(output, path), 'utf8');
const readJson = <T = unknown>(path: string): T => JSON.parse(read(path)) as T;

interface IslandMetric {
  tag: string;
  chunkUrl: string;
  chunkFile: string;
  rawBytes: number;
  gzipBytes: number;
  closureFiles: string[];
  closureRawBytes: number;
  closureGzipBytes: number;
  strategy: string;
}
interface LaneMetric {
  tag: string;
  chunkFile: string;
  rawBytes: number;
  gzipBytes: number;
  closureFiles: string[];
  closureRawBytes: number;
  closureGzipBytes: number;
}
interface SiteMetrics {
  homepage: { pages: number; javascriptBytes: number; gzipBytes: number };
  homepageZh: { javascriptBytes: number; gzipBytes: number };
  islands: IslandMetric[];
  lanes: { element: LaneMetric; lit: LaneMetric };
  hero: {
    en: { hostHtml: string; dsdHtml: string };
    zh: { hostHtml: string; dsdHtml: string };
  };
}
interface Ledger {
  pages: {
    path: string;
    javascriptBytes: number;
    javascriptGzipBytes: number;
    unresolvedScripts: string[];
  }[];
  homepage: { pages: number; javascriptBytes: number; gzipBytes: number };
  assets: { path: string; bytes: number }[];
}

const ledger = readJson<Ledger>('oe-ledger.json');
const metrics = readJson<SiteMetrics>('oe-site-metrics.json');

/** Walk the static import closure of the scripts and modulepreloads in a page. */
function initialScriptGraph(html: string): { urls: string[]; code: string } {
  const urls = new Set<string>();
  const initial: string[] = [];
  for (const match of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) initial.push(match[1]!);
  for (const match of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)) {
    initial.push(match[1]!);
  }
  const queue = [...initial];
  while (queue.length > 0) {
    const url = queue.pop()!;
    if (urls.has(url)) continue;
    urls.add(url);
    if (!url.startsWith('/')) continue;
    const file = join(output, url);
    if (!existsSync(file)) continue;
    const code = readFileSync(file, 'utf8');
    for (const match of code.matchAll(
      /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g,
    )) {
      try {
        queue.push(new URL(match[1]!, 'https://site.invalid' + url).pathname);
      } catch {
        // Ignore malformed import specifiers.
      }
    }
  }
  const code = [...urls]
    .filter((url) => url.startsWith('/') && existsSync(join(output, url)))
    .map((url) => readFileSync(join(output, url), 'utf8'))
    .join('\n');
  return { urls: [...urls].sort(), code };
}

function fileNames(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? fileNames(path) : [relative(output, path)];
  });
}

test('the production ledger describes the published bilingual site', () => {
  expect(ledger.pages.length).toBeGreaterThanOrEqual(70);
  for (const page of ledger.pages)
    expect(existsSync(join(output, page.path, 'index.html')), page.path).toBe(true);
  expect(ledger.homepage.javascriptBytes).toBeGreaterThan(0);
  expect(read('index.html')).toContain(String(ledger.homepage.gzipBytes));
  expect(read('zh/index.html')).toContain('lang="zh"');
  expect(ledger.pages.find((page) => page.path === '/zh')).toBeTruthy();
});

test('public reference and search artifacts are generated', () => {
  const index = readJson<{ errorCodes: string[]; entries: { entry: string }[] }>(
    'reference-index.json',
  );
  expect(index.errorCodes).toContain('OE-ROUTE-006');
  expect(index.entries.some((entry) => entry.entry === '@openelement/element')).toBe(true);
  for (const file of ['pagefind/pagefind.js', 'sitemap.xml', 'llms.txt', 'assets/inter.woff2']) {
    expect(existsSync(join(output, file)), file).toBe(true);
  }
  expect(read('reference/errors/index.html')).toContain('OE-ROUTE-006');
  expect(read('reference/errors/index.html')).toContain('data-pagefind-body');
});

test('current guides have no unresolved content placeholders', () => {
  for (const path of [
    'start/getting-started',
    'start/tutorial',
    'core/components',
    'core/routing',
    'guides/forms',
    'guides/security',
    'guides/styling',
    'guides/migration',
  ]) {
    for (const prefix of ['', 'zh/']) {
      const html = read(prefix + path + '/index.html');
      expect(html).not.toMatch(/\{\{[A-Z_]+\}\}/);
      expect(html).toContain('data-pagefind-body');
    }
  }
});

test('homepage ships the bilingual hero, live X-Ray tabs and two-lane proof', () => {
  const en = read('index.html');
  const zh = read('zh/index.html');
  expect(en).toContain(
    'Build with the browser. 0-JS HTML by default. Compiled Custom Elements where it moves.',
  );
  expect(zh).toContain('顺应浏览器而建。默认输出 0-JS HTML，仅在交互处编译为原生 Custom Element。');
  for (const html of [en, zh]) {
    expect(html).toContain('<oe-hero-island');
    expect(html).toContain('<oe-xray-tabs');
    expect(html).toContain('01 SSR HTML');
    expect(html).toContain('02 DSD &lt;template&gt;');
    expect(html).not.toContain('&amp;lt;template');
    expect(html).toContain('03 Island JS');
    expect(html).toContain(html === en ? 'No-JS snapshot' : 'No-JS 快照');
    expect(html).toContain('<oe-quote-lane');
    expect(html).toContain('<oe-lit-quote');
    expect(html).toContain('defer-hydration');
    expect(html).toContain('Two Lanes, One DOM');
    expect(html).toContain('Proof, not promises');
    expect(html).toContain('Lit Adapter is opt-in: 0 bytes on pages without Lit islands.');
    expect(html).not.toContain('data-pagefind-body');
    expect(html).toContain('data-home-metrics');
    expect(html).toContain('data-island-js');
    expect(html).toContain('data-lane-cost');
  }
});

test('homepage metrics come from the same production build and the measured chunks exist', () => {
  expect(metrics.homepage.javascriptBytes).toBe(ledger.homepage.javascriptBytes);
  expect(metrics.homepage.gzipBytes).toBe(ledger.homepage.gzipBytes);
  expect(metrics.homepage.pages).toBe(ledger.homepage.pages);
  const zhPage = ledger.pages.find((page) => page.path === '/zh')!;
  expect(metrics.homepageZh.javascriptBytes).toBe(zhPage.javascriptBytes);
  expect(metrics.homepageZh.gzipBytes).toBe(zhPage.javascriptGzipBytes);

  const en = read('index.html');
  expect(en).toContain(`data-pages="${ledger.homepage.pages}"`);
  expect(en).toContain(`data-js-bytes="${ledger.homepage.javascriptBytes}"`);
  expect(en).toContain(`data-js-gzip="${ledger.homepage.gzipBytes}"`);
  const zh = read('zh/index.html');
  expect(zh).toContain(`data-js-bytes="${zhPage.javascriptBytes}"`);

  const checkClosure = (closureFiles: string[], raw: number, gzip: number, label: string) => {
    let measuredRaw = 0;
    let measuredGzip = 0;
    for (const file of closureFiles) {
      const path = join(output, 'client', file);
      expect(existsSync(path), `${label} closure file ${file}`).toBe(true);
      const source = readFileSync(path);
      measuredRaw += source.byteLength;
      measuredGzip += gzipSync(source, { level: 9 }).length;
    }
    expect(measuredRaw, `${label} raw closure`).toBe(raw);
    expect(measuredGzip, `${label} gzip closure`).toBe(gzip);
  };

  for (const island of metrics.islands) {
    const file = join(output, 'client', island.chunkFile);
    expect(existsSync(file), island.chunkFile).toBe(true);
    const source = readFileSync(file);
    expect(source.byteLength, `${island.tag} raw`).toBe(island.rawBytes);
    expect(gzipSync(source, { level: 9 }).length, `${island.tag} gzip`).toBe(island.gzipBytes);
    expect(island.chunkUrl).toBe('/client/' + island.chunkFile);
    checkClosure(island.closureFiles, island.closureRawBytes, island.closureGzipBytes, island.tag);
    expect(en).toContain(`data-chunk-bytes="${island.rawBytes}"`);
    expect(en).toContain(`data-chunk-gzip="${island.gzipBytes}"`);
  }
  for (const [name, lane] of Object.entries(metrics.lanes)) {
    expect(lane.closureRawBytes, `${name} lane measured`).toBeGreaterThan(0);
    checkClosure(lane.closureFiles, lane.closureRawBytes, lane.closureGzipBytes, name);
  }
  expect(en).toContain(`data-element-bytes="${metrics.lanes.element.closureRawBytes}"`);
  expect(en).toContain(`data-lit-bytes="${metrics.lanes.lit.closureRawBytes}"`);
  expect(metrics.lanes.lit.closureFiles.some((file) => /\/lit-[^/]+\.js$/.test(file))).toBe(true);
  expect(metrics.lanes.lit.closureFiles.some((file) => /\/lit-hydrate-[^/]+\.js$/.test(file))).toBe(
    true,
  );
});

test('hero SSR markup and DSD are the real emitted markup', () => {
  const en = read('index.html');
  const zh = read('zh/index.html');
  expect(metrics.hero.en.hostHtml).toContain('<oe-hero-island');
  expect(metrics.hero.zh.hostHtml).toContain('lang="zh"');
  expect(en).toContain(metrics.hero.en.hostHtml);
  expect(zh).toContain(metrics.hero.zh.hostHtml);
  expect(en).toContain(metrics.hero.en.dsdHtml);
  expect(zh).toContain(metrics.hero.zh.dsdHtml);
  expect(metrics.hero.en.dsdHtml).toContain('<template shadowrootmode="open">');
  expect(metrics.hero.en.dsdHtml).toContain('value="3"');
  expect(en).toContain('data-hero-dsd');
});

test('DSD carries only thin component CSS — no document Tailwind or Basecoat sheet', () => {
  const dsd = metrics.hero.en.dsdHtml;
  expect(dsd).not.toContain('<style');
  expect(dsd).not.toContain('--tw-');
  expect(dsd).not.toContain('tailwindcss');
  const links = [...dsd.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(
    (match) => match[1]!,
  );
  expect(links.length).toBeGreaterThan(0);
  let total = 0;
  for (const href of links) {
    expect(href.startsWith('/client/assets/'), href).toBe(true);
    const file = join(output, href);
    expect(existsSync(file), href).toBe(true);
    const css = readFileSync(file, 'utf8');
    const size = statSync(file).size;
    total += size;
    expect(size, `${href} size`).toBeLessThan(8_000);
    expect(css, href).not.toContain('tailwindcss');
    expect(css, href).not.toContain('basecoat');
    expect(css, href).not.toContain('--tw-');
  }
  expect(total).toBeLessThan(10_000);
  expect(read('site.css')).toContain('tailwindcss');
  expect(read('site.css')).toContain('--oe-brand');
});

test('first-screen and docs never load Lit; docs have no islands and no Lit chunks', () => {
  const en = read('index.html');
  const enGraph = initialScriptGraph(en);
  expect(enGraph.urls.join(' ')).not.toMatch(/lit|island-oe-/);
  expect(enGraph.code).not.toContain('LitElement');
  expect(enGraph.code).not.toContain('lit-html');
  expect(en).not.toMatch(/modulepreload[^>]*href="[^"]*lit/);
  expect(en).not.toMatch(/<script[^>]*src="[^"]*lit/);

  for (const path of [
    'core/components',
    'guides/styling',
    'zh/core/components',
    'reference/element',
  ]) {
    const html = read(path + '/index.html');
    expect(html, path).not.toContain('<oe-hero-island');
    expect(html, path).not.toContain('<oe-lit-quote');
    expect(html, path).not.toContain('<oe-xray-tabs');
    expect(html, path).not.toMatch(/\/client\/islands\/island-/);
    expect(html, path).not.toMatch(/\/client\/islands\/lit-/);
    expect(html, path).not.toMatch(/\/client\/islands\/activate-/);
    const graph = initialScriptGraph(html);
    expect(graph.urls.join(' '), path).not.toMatch(/lit|island-|activate-/);
    expect(graph.code, path).not.toContain('LitElement');
    expect(graph.code, path).not.toContain('lit-html');
  }
  const manifests = readdirSync(join(output, 'island-manifests'))
    .filter((file) => file.endsWith('.json'))
    .map((file) =>
      readJson<{ route: string; islands: { tagName: string }[] }>('island-manifests/' + file),
    );
  for (const route of [
    '/core/components',
    '/guides/styling',
    '/zh/core/components',
    '/reference/element',
  ]) {
    const manifest = manifests.find((item) => item.route === route);
    expect(manifest, route).toBeTruthy();
    expect(manifest!.islands, route).toEqual([]);
  }
  const homeManifest = manifests.find((item) => item.route === '/')!;
  expect(homeManifest.islands.map((island) => island.tagName)).toEqual([
    'oe-hero-island',
    'oe-lit-quote',
    'oe-quote-lane',
    'oe-xray-tabs',
  ]);
});

test('Basecoat is CSS only: zero Basecoat JavaScript and no old package dependencies in output', () => {
  const files = fileNames(output);
  expect(files.some((file) => /basecoat.*\.js$/i.test(file))).toBe(false);
  const scripts = files.filter((file) => file.endsWith('.js'));
  for (const file of scripts) {
    const source = readFileSync(join(output, file), 'utf8');
    expect(source, file).not.toMatch(/basecoat/i);
    expect(source, file).not.toContain('@openelement/ui');
    expect(source, file).not.toContain('@openelement/compiler');
  }
  for (const html of [read('index.html'), read('core/components/index.html')]) {
    expect(html).not.toMatch(/<script[^>]*src="[^"]*basecoat/i);
    expect(html).not.toMatch(/<link[^>]*href="[^"]*basecoat/i);
  }
  const css = read('site.css');
  expect(css).toContain('.btn');
  expect(css).toContain('.card');
  expect(css).toContain('.tabs');
  expect(css).toContain('.badge');
  expect(css).toContain('--oe-brand');
  expect(css).toContain('@font-face');
});

test('no page ships inline executable scripts and every page preloads the font', () => {
  for (const page of ledger.pages) {
    const html = read(page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html');
    for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      expect(match[1], page.path + ' inline script').toMatch(/\bsrc=/);
      expect(match[2], page.path + ' inline script body').toBe('');
    }
    expect(html, page.path).toContain(
      '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="/assets/inter.woff2">',
    );
    expect(html, page.path).toMatch(/<script src="\/preference\.js"><\/script>/);
  }
});

test('header/footer, exact language alternates and docs navigation are server-rendered', () => {
  const doc = read('core/components/index.html');
  expect(doc).toContain('href="/zh/core/components"');
  expect(doc).toContain('aria-current="page"');
  expect(doc).toContain('oe-header');
  expect(doc).toContain('oe-footer');
  expect(doc).toContain('data-theme-toggle');
  expect(doc).toContain('<doc-search></doc-search>');
  const zhDoc = read('zh/core/components/index.html');
  expect(zhDoc).toContain('href="/core/components"');
  expect(zhDoc).toContain('lang="zh"');
  const home = read('index.html');
  expect(home).toContain('href="/zh"');
  expect(read('zh/index.html')).toContain('href="/"');
});

test('homepage and first-layer docs contain no retired layer vocabulary', () => {
  const retired =
    /\bT[0-3]\b|Nitro|Hono|definePage|defineIslandConfig|openPipeline|@openelement\/ui|Open Props/;
  const pages = [
    'index.html',
    'zh/index.html',
    ...['start/getting-started', 'start/tutorial', 'core/components', 'core/routing'].flatMap(
      (path) => [path + '/index.html', 'zh/' + path + '/index.html'],
    ),
    ...[
      'guides/styling',
      'guides/forms',
      'guides/security',
      'guides/migration',
      'guides/updates/a-clearer-open-element-site',
    ].flatMap((path) => [path + '/index.html', 'zh/' + path + '/index.html']),
  ];
  for (const page of pages) {
    const html = read(page);
    const match = retired.exec(html);
    expect(match?.[0], `${page} contains ${match?.[0]}`).toBeUndefined();
  }
});

test('bento proof links point at real repository files and cite ADR-0200 (not retired ADR-0189)', () => {
  const html = read('index.html');
  const links = [
    ...html.matchAll(
      /href="https:\/\/github\.com\/open-element\/openelement\/(?:blob|tree)\/main\/([^"]+)"/g,
    ),
  ].map((match) => match[1]!);
  expect(links.length).toBeGreaterThanOrEqual(5);
  for (const link of links) expect(existsSync(join(repo, link)), link).toBe(true);
  expect(links).toContain('docs/release/public-interface-snapshot.json');
  expect(links).toContain('docs/adr/ADR-0200-module-boundaries.md');
  expect(links).toContain('docs/agent-contract.md');
  expect(links).toContain('docs/adr/ADR-0196-installed-manual.md');
  expect(links).toContain('www/beta3/build.mjs');
  expect(links).toContain('.github/workflows/autoflow-ci.yml');
  expect(html).toContain('ADR-0200');
  expect(html).toContain('ADR-0189');
  expect(links).not.toContain('docs/adr/ADR-0189-file-size-ceiling.md');
});

test('theme preference runs before first paint and all internal links resolve', () => {
  const home = read('index.html');
  const preference = home.indexOf('<script src="/preference.js"></script>');
  const body = home.indexOf('<body>');
  expect(preference).toBeGreaterThan(-1);
  expect(preference).toBeLessThan(body);
  for (const page of ledger.pages) {
    const html = read(page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html');
    for (const match of html.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) {
      const url = match[1]!;
      if (url.startsWith('//')) continue;
      let target = url.endsWith('/') ? join(output, url, 'index.html') : join(output, url);
      if (!existsSync(target) && !url.endsWith('/') && !/\.[a-z0-9]+$/i.test(url))
        target = join(output, url, 'index.html');
      if (!existsSync(target) && !existsSync(join(output, url)))
        throw new Error(`${page.path} links to missing ${url}`);
    }
  }
});
