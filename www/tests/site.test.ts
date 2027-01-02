import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { inlineScriptTags, plainText, scriptTags } from '../../oros/__tests__/html-script-tags.ts';
import {
  EMPTY_SITE_METRICS,
  renderIslandJsHtml,
  renderSnapshotHtml,
} from '../site-metrics-format.ts';
import { commandFor, heroCopy } from '../components/hero-copy.ts';

const output = fileURLToPath(new URL('../dist-public/', import.meta.url));
const repo = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string) => readFileSync(join(output, path), 'utf8');
const readJson = <T = unknown>(path: string): T => JSON.parse(read(path)) as T;
const siteCssHref = () =>
  /<link rel="stylesheet" href="(\/assets\/site\.[a-f0-9]+\.css)">/.exec(read('index.html'))?.[1];
const readSiteCss = () => {
  const href = siteCssHref();
  if (!href) throw new Error('index.html is missing the hashed site.css link');
  return read(href.slice(1));
};
const heroCssHref = () =>
  /<link rel="stylesheet" href="(\/assets\/oe-hero-island\.[a-f0-9]+\.css)">/.exec(
    read('index.html'),
  )?.[1];
const readHeroCss = () => {
  const href = heroCssHref();
  if (!href) throw new Error('index.html is missing the hashed hero CSS link');
  return read(href.slice(1));
};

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
  homepageJs: {
    rawBytes: number;
    gzipBytes: number;
    initialRawBytes: number;
    initialGzipBytes: number;
    eagerIslandRawBytes: number;
    eagerIslandGzipBytes: number;
  };
  homepageZhJs: {
    rawBytes: number;
    gzipBytes: number;
    initialRawBytes: number;
    initialGzipBytes: number;
    eagerIslandRawBytes: number;
    eagerIslandGzipBytes: number;
  };
  islands: IslandMetric[];
  lanes: { element: LaneMetric; lit: LaneMetric };
  hero: {
    en: { hostHtml: string; dsdHtml: string };
    zh: { hostHtml: string; dsdHtml: string };
  };
  highlights: {
    en: { hostHtml: string; dsdHtml: string };
    zh: { hostHtml: string; dsdHtml: string };
    heroSource: string;
    interopCode: string;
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
  for (const script of scriptTags(html)) if (script.src) initial.push(script.src);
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
      /(?:import|export)\s*(?:[^'"]*?\s*from\s*)?['"](\.\.?\/[^'"]+)['"]/g,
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
  expect(ledger.pages.length).toBeGreaterThanOrEqual(38);
  for (const page of ledger.pages)
    expect(existsSync(join(output, page.path, 'index.html')), page.path).toBe(true);
  expect(ledger.homepage.javascriptBytes).toBeGreaterThan(0);
  expect(read('index.html')).toContain(String(ledger.homepage.gzipBytes));
  expect(read('zh/index.html')).toContain('lang="zh"');
  expect(ledger.pages.find((page) => page.path === '/zh')).toBeTruthy();
});

test('the migration guide and retired Beta 2 archive are gone while the blog stays published', () => {
  expect(ledger.pages.some((page) => page.path.includes('/guides/migration'))).toBe(false);
  expect(existsSync(join(output, 'guides/migration'))).toBe(false);
  expect(existsSync(join(repo, 'www/content/guides/migration.md'))).toBe(false);
  expect(existsSync(join(repo, 'www/content/guides/migration.zh.md'))).toBe(false);
  expect(existsSync(join(repo, 'www/content/docs'))).toBe(false);
  expect(
    existsSync(join(repo, 'www/content/blog/why-build-a-new-web-components-framework.md')),
  ).toBe(true);
  expect(
    ledger.pages.some((page) => page.path === '/blog/why-build-a-new-web-components-framework'),
  ).toBe(true);
  expect(
    ledger.pages.some((page) => page.path === '/zh/blog/why-build-a-new-web-components-framework'),
  ).toBe(true);
  for (const page of ledger.pages) {
    const html = read(page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html');
    expect(html, page.path).not.toContain('/guides/migration/');
    expect(html, page.path).not.toContain('Beta 2 archive');
    expect(html, page.path).not.toContain('Beta 2 归档');
  }
  const searchSrc = scriptTags(read('index.html')).find((script) =>
    /^\/assets\/search\.[a-f0-9]+\.js$/.test(script.src ?? ''),
  )?.src;
  expect(searchSrc).toBeTruthy();
  const search = read(searchSrc!.slice(1));
  expect(search).not.toContain('isBeta2Archive');
  expect(search).not.toContain('Beta 2 archive');
  expect(read('_redirects')).not.toContain('migration');
});

test('the examples showcase and /examples/ pages are removed', () => {
  expect(existsSync(join(output, 'examples'))).toBe(false);
  expect(existsSync(join(output, 'zh/examples'))).toBe(false);
  expect(ledger.pages.some((page) => page.path.includes('/examples'))).toBe(false);
  expect(read('sitemap.xml')).not.toContain('/examples/');
  expect(read('llms.txt')).not.toContain('/examples/');
  for (const page of ledger.pages) {
    const html = read(page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html');
    expect(html, page.path).not.toContain('href="/examples/"');
    expect(html, page.path).not.toContain('href="/zh/examples/"');
  }
  const home = read('index.html');
  expect(home).not.toContain('id="examples"');
  expect(home).not.toContain('oe-examples');
  const header = /<header[\s\S]*?<\/header>/.exec(home)?.[0] ?? '';
  expect(header).not.toContain('>Examples</a>');
  const footer = /<footer[\s\S]*?<\/footer>/.exec(home)?.[0] ?? '';
  expect(footer).not.toContain('>Examples</a>');
});

test('public reference and search artifacts are generated', () => {
  const index = readJson<{
    errorCodes: string[];
    entries: { entry: string; symbols: { name: string }[] }[];
  }>('reference-index.json');
  expect(index.errorCodes).toContain('OE-ROUTE-006');
  expect(index.errorCodes).toContain('OE_CSRF_INVALID_ALLOWED_ORIGIN');
  expect(index.errorCodes).toContain('OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED');
  expect(index.errorCodes).toContain('OE_MIGRATE_SIDECAR_INVALID');
  for (const code of ['OEC9043', 'OEC9050', 'OEC9051', 'OEC9058']) {
    expect(index.errorCodes, code).toContain(code);
  }
  expect(index.entries.some((entry) => entry.entry === '@openelement/element')).toBe(true);
  expect(
    index.entries
      .find((entry) => entry.entry === '@openelement/element')
      ?.symbols.some((symbol) => symbol.name === 'useFormInternals'),
  ).toBe(true);
  for (const file of ['pagefind/pagefind.js', 'sitemap.xml', 'llms.txt', 'assets/inter.woff2']) {
    expect(existsSync(join(output, file)), file).toBe(true);
  }
  expect(read('errors/index.html')).toContain('OE-ROUTE-006');
  expect(read('errors/index.html')).toContain('data-pagefind-body');
  expect(existsSync(join(output, 'reference/errors'))).toBe(false);
  expect(existsSync(join(output, 'zh/reference/errors'))).toBe(false);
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
    'guides/deployment',
    'guides/interop',
    'guides/cli-and-config',
    'guides/compare',
    'guides/faq',
  ]) {
    for (const prefix of ['', 'zh/']) {
      const html = read(prefix + path + '/index.html');
      expect(html).not.toMatch(/\{\{[A-Z_]+\}\}/);
      expect(html).toContain('data-pagefind-body');
    }
  }
});

test('documentation code samples are highlighted Shiki figures with captions', () => {
  for (const page of [
    'docs/index.html',
    'core/components/index.html',
    'zh/docs/index.html',
    'zh/core/components/index.html',
  ]) {
    const html = read(page);
    expect(html, page).toMatch(
      /<figure class="sample"><figcaption[^>]*>[^<]+<\/figcaption><pre class="shiki css-variables"/,
    );
    expect(html, page).toMatch(/class="hc-[a-z]+"/);
  }
  expect(readSiteCss()).toContain('.hc-k');
});

test('homepage ships the bilingual hero, zero-JS X-Ray inspector and two-lane proof', () => {
  const en = read('index.html');
  const zh = read('zh/index.html');
  expect(en).toContain('<span class="block">Build with</span>');
  expect(en).toContain('oe-hero-accent block text-[var(--site-accent-muted)]');
  expect(en).toContain('the browser.');
  expect(en).toContain('Write ordinary TSX');
  expect(en).toContain('native Custom Elements');
  expect(en).toContain('WinterCG');
  expect(zh).toContain('写普通 TSX');
  expect(zh).toContain('原生 Custom Elements');
  expect(en).not.toContain('ships three packages');
  expect(zh).not.toContain('只发布三个包');
  expect(zh).toContain('<span class="block">用浏览器原生能力</span>');
  expect(zh).toContain('oe-hero-accent block text-[var(--site-accent-muted)]');
  expect(zh).toContain('构建应用。');
  expect(en).toContain('npm create @openelement my-app');
  expect(en).toContain('Requires Node.js 22.12+.');
  expect(en).toContain('oe-release badge');
  expect(en).not.toContain('oe-gloss');
  expect(zh).not.toContain('oe-gloss');
  expect(en).toContain('oe-evidence-grid');
  expect(en).toContain('From source to browser');
  expect(en).toContain('Two lanes, one DOM.');
  expect(zh).toContain('两条轨道，同一份 DOM。');
  expect(en).toContain('Why openElement');
  expect(zh).toContain('为什么是 openElement');
  expect(en).not.toContain('Real examples, runnable locally');
  expect(zh).not.toContain('真实示例，本地可跑');
  expect(en).toContain('Read the docs');
  expect(en).toContain('href="/docs/"');
  expect(zh).toContain('阅读文档');
  expect(zh).toContain('href="/zh/docs/"');
  expect(en).toContain('API reference');
  expect(en).toContain('Generated from the current Element &amp; Router source.');
  expect(zh).toContain('API 参考');
  expect(zh).toContain('由当前 Element 与 Router 源码自动生成。');
  expect(en).toContain('href="/reference/"');
  expect(zh).toContain('href="/zh/reference/"');
  expect(en).toContain('>Components</a>');
  expect(en).toContain('Element API');
  expect(en).toContain('href="/reference/element/"');
  expect(zh).toContain('组件模型');
  expect(zh).toContain('href="/zh/reference/element/"');
  expect(en).toContain('Tutorial');
  expect(en).toContain('href="/start/tutorial/"');
  expect(zh).toContain('教程');
  expect(zh).toContain('href="/zh/start/tutorial/"');
  for (const html of [en, zh]) {
    expect(html).toContain('<oe-hero-island');
    expect(html).not.toContain('oe-xray-tabs');
    expect(html).toContain(html === en ? '01 Source' : '01 源码');
    expect(html).toContain('02 SSR HTML');
    expect(html).toContain('03 DSD');
    expect(html).toContain('04 Island JS');
    expect(html).toContain(html === en ? 'No-JS snapshot' : 'No-JS 快照');
    expect(html).toContain(html === en ? 'No-JS Snapshot' : 'No-JS 快照');
    expect(html).toContain(html === en ? 'Rendering layers' : '渲染层视图');
    expect(html).toContain('class="xray-root');
    expect(html).toContain('<fieldset class="xray-fieldset">');
    expect(html).toContain('<legend class="sr-only">');
    expect(html).toContain('type="radio"');
    expect(html).toContain('name="xray-tab"');
    expect(html).toMatch(/id="xray-tab-source"[^>]*checked/);
    expect(html).toContain('for="xray-tab-source"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('id="xray-snapshot-toggle"');
    expect(html).toContain('for="xray-snapshot-toggle"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('role="tab"');
    expect(html).not.toContain('aria-selected');
    expect(html).toContain(
      '<oe-quote-scope data-oe-ssr="" data-oe-activate="load" data-oe-props="{}">',
    );
    expect(html).toContain('<template shadowrootmode="open"><slot></slot></template>');
    expect(html).toContain('<oe-quote-lane');
    expect(html).toContain('<oe-lit-quote');
    expect(html).not.toContain('oe-quote-change');
    expect(html).toContain('data-lit-range');
    expect(html).toContain('defer-hydration');
    expect(html).not.toContain('data-pagefind-body');
    expect(html).toContain('data-home-metrics');
    expect(html).toContain('data-island-js');
    expect(html).toContain('data-lane-cost');
    expect(html).toContain('data-xray-panel="source"');
    expect(html).toContain('data-xray-panel="ssr"');
    expect(html).toContain('data-xray-panel="dsd"');
    expect(html).toContain('data-xray-panel="js"');
    expect(html).toContain('data-xray-toggle');
    expect(html).toContain('id="hero-project"');
    expect(html).toContain('value="my-app"');
    expect(html).toContain('aria-invalid="false"');
    expect(html).toContain('<output aria-live="polite" tabindex="0">');
    // Basecoat components carry the UI: badges, buttons, cards and tabs.
    expect(html).toContain('badge ');
    expect(html).toContain('btn ');
    expect(html).toContain('card ');
    expect(html).toContain('tabs ');
    expect(html).toContain('data-variant="line"');
  }
  expect(en).toContain('Lit Adapter is opt-in: 0 bytes on pages without Lit islands.');
  expect(zh).toContain('Lit Adapter 默认不启用：没有 Lit 岛的页面加载 0 字节。');
  expect(zh).not.toContain('Lit Adapter is opt-in');
  expect(en).toContain('Interactive project scaffolder');
  expect(en).toContain('Full-stack');
  expect(en).toContain('HTTP API');
  expect(en).toContain('Oros Docs');
  expect(en).toContain('Project name');
  expect(en).toContain('npm create @openelement my-app');
  expect(zh).toContain('交互式项目生成器');
  expect(zh).toContain('全栈应用');
  expect(zh).toContain('Oros 文档');
  expect(zh).toContain('项目名称');
  const heroSource = readFileSync(
    join(repo, 'www/components/oe-hero-island.tsx'),
    'utf8',
  ).trimEnd();
  const heroSourceLines = heroSource.split('\n').length;
  expect(heroSourceLines).toBeGreaterThanOrEqual(55);
  expect(heroSourceLines).toBeLessThanOrEqual(100);
  expect(en).toContain(`Expand · ${heroSourceLines} lines`);
  expect(zh).toContain(`展开 · ${heroSourceLines} 行`);
});

test('homepage metrics come from the same production build and the measured chunks exist', () => {
  expect(metrics.homepage.javascriptBytes).toBe(ledger.homepage.javascriptBytes);
  expect(metrics.homepage.gzipBytes).toBe(ledger.homepage.gzipBytes);
  expect(metrics.homepage.pages).toBe(ledger.homepage.pages);
  // The evidence strip reports the JavaScript the browser actually downloads
  // on load: the ledger's initial module graph plus the `load`-strategy island
  // chunks. `visible` islands stay out of this number.
  const eager = metrics.islands.filter((island) => island.strategy === 'load');
  const eagerRaw = eager.reduce((total, island) => total + island.rawBytes, 0);
  const eagerGzip = eager.reduce((total, island) => total + island.gzipBytes, 0);
  expect(metrics.homepageJs.initialRawBytes).toBe(ledger.homepage.javascriptBytes);
  expect(metrics.homepageJs.initialGzipBytes).toBe(ledger.homepage.gzipBytes);
  expect(metrics.homepageJs.eagerIslandRawBytes).toBe(eagerRaw);
  expect(metrics.homepageJs.eagerIslandGzipBytes).toBe(eagerGzip);
  expect(metrics.homepageJs.rawBytes).toBe(ledger.homepage.javascriptBytes + eagerRaw);
  expect(metrics.homepageJs.gzipBytes).toBe(ledger.homepage.gzipBytes + eagerGzip);
  expect(metrics.homepageJs.rawBytes).toBeGreaterThan(ledger.homepage.javascriptBytes);
  const zhPage = ledger.pages.find((page) => page.path === '/zh')!;
  expect(metrics.homepageZh.javascriptBytes).toBe(zhPage.javascriptBytes);
  expect(metrics.homepageZh.gzipBytes).toBe(zhPage.javascriptGzipBytes);
  expect(metrics.homepageZhJs.rawBytes).toBe(zhPage.javascriptBytes + eagerRaw);

  const en = read('index.html');
  expect(en).toContain(`data-pages="${ledger.homepage.pages}"`);
  expect(en).toContain(`data-js-bytes="${metrics.homepageJs.rawBytes}"`);
  expect(en).toContain(`data-js-gzip="${metrics.homepageJs.gzipBytes}"`);
  expect(en).toContain(`data-initial-js-bytes="${ledger.homepage.javascriptBytes}"`);
  expect(en).toContain(`data-initial-js-gzip="${ledger.homepage.gzipBytes}"`);
  const hero = metrics.islands.find((island) => island.tag === 'oe-hero-island')!;
  expect(en).toContain(`data-hero-chunk-bytes="${hero.rawBytes}"`);
  expect(en).toContain(`data-hero-chunk-gzip="${hero.gzipBytes}"`);
  const zh = read('zh/index.html');
  expect(zh).toContain(`data-js-bytes="${metrics.homepageZhJs.rawBytes}"`);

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
  const laneCost = en.slice(en.indexOf('data-lane-cost'), en.indexOf('data-lane-cost') + 2000);
  const elementBar = /data-lane="element"[\s\S]*?<rect width="(\d+)"/.exec(laneCost)?.[1];
  const litBar = /data-lane="lit"[\s\S]*?<rect width="(\d+)"/.exec(laneCost)?.[1];
  expect(Number(elementBar)).toBeGreaterThan(0);
  expect(Number(litBar)).toBe(100);
  expect(Number(elementBar)).toBeLessThan(Number(litBar));
  expect(Number(elementBar)).toBe(
    Math.max(
      4,
      Math.round(
        (metrics.lanes.element.closureGzipBytes / metrics.lanes.lit.closureGzipBytes) * 100,
      ),
    ),
  );
  expect(metrics.lanes.lit.closureFiles.some((file) => /\/lit-[^/]+\.js$/.test(file))).toBe(true);
  expect(metrics.lanes.lit.closureFiles.some((file) => /\/lit-hydrate-[^/]+\.js$/.test(file))).toBe(
    true,
  );
  const litClosureGzip = metrics.lanes.lit.closureGzipBytes;
  for (const tag of ['oe-hero-island', 'oe-quote-lane']) {
    const island = metrics.islands.find((item) => item.tag === tag);
    expect(island, tag).toBeTruthy();
    expect(island!.closureGzipBytes, `${tag} closure below Lit`).toBeLessThan(litClosureGzip);
  }
  expect(metrics.islands.find((island) => island.tag === 'oe-xray-tabs')).toBeUndefined();
  expect(
    metrics.islands.filter((island) => island.strategy === 'load').map((island) => island.tag),
  ).toEqual(['oe-hero-island', 'oe-quote-scope']);
  for (const file of fileNames(join(output, 'client'))) {
    if (!file.endsWith('.js')) continue;
    expect(read(file), file).not.toContain('oe-xray-tabs');
  }
  expect(metrics.islands.find((island) => island.tag === 'oe-hero-island')!.strategy).toBe('load');
});

test('the quote lanes share an ancestor WCCG context with no DOM event bus', () => {
  const lane = readFileSync(join(repo, 'www/components/oe-quote-lane.tsx'), 'utf8');
  const scope = readFileSync(join(repo, 'www/components/oe-quote-scope.tsx'), 'utf8');
  const widget = readFileSync(join(repo, 'www/lit/quote-widget.ts'), 'utf8');
  for (const [name, source] of [
    ['oe-quote-lane.tsx', lane],
    ['oe-quote-scope.tsx', scope],
  ] as const) {
    expect(source, name).not.toMatch(/querySelector(?:All)?|addEventListener/);
  }
  expect(lane).not.toMatch(/globalThis\.(?:Number|Math)/);
  expect(lane).not.toContain('oe-quote-change');
  expect(widget).not.toContain('oe-quote-change');
  expect(widget).not.toContain('document.addEventListener');
  expect(widget).not.toMatch(/source\s*===?\s*['"]lit['"]/);
  expect(scope).toContain('attachContextProvider');
  expect(lane).toContain('context-request');
  expect(widget).toContain('LitContextController');
  expect(read('index.html')).toContain(
    '<oe-quote-scope data-oe-ssr="" data-oe-activate="load" data-oe-props="{}">',
  );
  expect(read('index.html')).toContain('<template shadowrootmode="open"><slot></slot></template>');
  for (const file of fileNames(join(output, 'client'))) {
    if (!file.endsWith('.js')) continue;
    expect(read(file), file).not.toContain('oe-quote-change');
  }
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
  expect(metrics.hero.en.dsdHtml).toContain('id="hero-project"');
  expect(metrics.hero.en.dsdHtml).toContain('value="my-app"');
  expect(metrics.hero.en.dsdHtml).toContain('aria-invalid="false"');
  expect(metrics.hero.en.dsdHtml).toContain('<output aria-live="polite" tabindex="0">');
  expect(metrics.hero.en.dsdHtml).toContain('npm create @openelement my-app');
  expect(metrics.hero.en.dsdHtml).toContain('HTTP API');
  expect(metrics.hero.en.dsdHtml).toContain('pnpm');
  expect(metrics.hero.zh.dsdHtml).toContain('交互式项目生成器');
  expect(metrics.hero.zh.dsdHtml).toContain('项目名称');
  expect(metrics.hero.zh.dsdHtml).toContain('全栈应用');
  expect(en).toContain('data-hero-dsd');
});

test('hero scaffolder keeps accessible source and exact command matrix', () => {
  const source = readFileSync(join(repo, 'www/components/oe-hero-island.tsx'), 'utf8');
  expect(source).toContain('aria-pressed=');
  expect(source).toContain('aria-invalid=');
  expect(source).toContain('aria-describedby=');
  expect(source).not.toContain("role='alert'");
  expect(source).toContain("role='group'");
  expect(source).toContain("role='status'");
  expect(source).toContain("aria-live='polite'");
  expect(source).toContain("tabindex='0'");
  expect(source).toContain('autocomplete=');
  expect(source).toContain('autocapitalize=');
  expect(source).toContain('spellcheck={false}');
  expect(source).toContain('<output aria-live=');
  expect(source).toContain('aria-labelledby=');
  expect(source).not.toContain('localStorage');
  expect(source).not.toContain('hero-seats');
  expect(commandFor('showcase', 'npm', 'my-app')).toBe('npm create @openelement my-app');
  expect(commandFor('showcase', 'pnpm', 'my-app')).toBe('pnpm create @openelement my-app');
  expect(commandFor('showcase', 'bun', 'my-app')).toBe('bun create @openelement my-app');
  expect(commandFor('http', 'npm', 'my-app')).toBe(
    'npm create @openelement@latest my-app -- --template http',
  );
  expect(commandFor('http', 'pnpm', 'my-app')).toBe(
    'pnpm create @openelement my-app --template http',
  );
  expect(commandFor('oros', 'bun', 'my-app')).toBe(
    'bun create @openelement my-app --template oros',
  );
  expect(heroCopy.en.title).toContain('scaffolder');
  expect(heroCopy.zh.title).toContain('生成器');
  expect(heroCopy.en.copy).toBe('Copy');
  expect(heroCopy.zh.copied).toBe('已复制');
});

test('blog posts quote the verified build metrics', () => {
  const blogEn = readFileSync(
    join(repo, 'www/content/blog/why-build-a-new-web-components-framework.md'),
    'utf8',
  );
  const blogZh = readFileSync(
    join(repo, 'www/content/blog/why-build-a-new-web-components-framework.zh.md'),
    'utf8',
  );
  const comma = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const kb = (value: number) => (value / 1000).toFixed(1) + ' kB';
  const island = (tag: string) => metrics.islands.find((item) => item.tag === tag)!;
  const hero = island('oe-hero-island');
  const lane = island('oe-quote-lane');
  const lit = island('oe-lit-quote');
  for (const doc of [blogEn, blogZh]) {
    for (const item of [hero, lane, lit]) {
      expect(doc).toContain(`**${comma(item.closureRawBytes)} B**`);
      expect(doc).toContain(`**${comma(item.closureGzipBytes)} B**`);
      expect(doc).toContain(kb(item.closureRawBytes));
      expect(doc).toContain(kb(item.closureGzipBytes));
    }
    expect(doc).not.toContain('oe-xray-tabs');
    expect(doc).toContain(`**${comma(metrics.homepage.javascriptBytes)} B**`);
    expect(doc).toContain(`**${comma(metrics.homepage.gzipBytes)} B**`);
    expect(doc).toContain(`**${comma(metrics.homepageJs.rawBytes)} B**`);
    expect(doc).toContain(`**${comma(metrics.homepageJs.gzipBytes)} B**`);
    expect(doc).toContain(`${comma(metrics.homepageJs.eagerIslandRawBytes)} B`);
    expect(doc).toContain(`${comma(metrics.homepageJs.eagerIslandGzipBytes)} B`);
    expect(doc).toContain('1,029 B');
    expect(doc).toContain('643 B');
    expect(doc).toContain('5,651 B');
    expect(doc).toContain('2,351 B');
    expect(doc).toContain('434 B');
    expect(doc).not.toMatch(/\bKB\b/);
    expect(doc).toContain('export default function SeatPicker({ price = 24, max = 12 }');
    expect(doc).not.toContain('props.price ?? 24');
    expect(doc).not.toContain('props.max ?? 12');
    expect(doc).not.toContain('localStorage.removeItem');
    expect(doc).toContain('SSR/DSD');
  }
  expect(blogEn).toContain('client-only Lit');
  expect(blogZh).toContain('纯客户端 Lit');
  for (const doc of [blogEn, blogZh]) {
    for (const stale of [
      '24,302',
      '9,953',
      '25,593',
      '10,425',
      '28,388',
      '10,992',
      '38,426',
      '15,411',
      '48,666',
      '19,857',
      '12,808',
      '4,635',
      '13,793',
      '5,032',
      '9,169',
      '3,854',
      '10,240',
      '4,446',
      '4,086',
      '**1,039 B**',
      '25,632',
      '10,439',
      '25,282',
      '10,233',
      '23,732',
      '9,728',
      '25,607',
      '10,332',
      '56,832',
      '23,028',
      '18,206',
      '7,451',
      '15,577',
      '56,412',
      '22,800',
      '17,786',
      '7,220',
      '25,644',
      '10,447',
      '25,677',
      '10,357',
      '23,742',
      '9,718',
      '56,844',
      '23,039',
      '18,218',
      '7,459',
      '38,626',
      '15,580',
      '23,688',
      '9,679',
      '25,590',
      '10,420',
      '27,352',
      '10,538',
      '38,329',
      '15,390',
      '47,498',
      '19,237',
      '13,155',
      '5,363',
      '14,071',
      '5,054',
      '3,664',
      '3,847',
    ]) {
      expect(doc, `stale metric ${stale}`).not.toContain(stale);
    }
  }
});

test('homepage code regions are pre-highlighted Shiki blocks', () => {
  const heroSource = readFileSync(
    join(repo, 'www/components/oe-hero-island.tsx'),
    'utf8',
  ).trimEnd();
  for (const file of ['index.html', 'zh/index.html']) {
    const html = read(file);
    for (const marker of [
      /data-xray-panel="ssr"[\s\S]*?<\/pre>/,
      /data-xray-panel="dsd"[\s\S]*?<\/pre>/,
      /<pre[^>]*id="hero-source-code"[\s\S]*?<\/pre>/,
      /<details class="oe-proof[\s\S]*?<\/pre>/,
      /data-nojs-snapshot[\s\S]*?<\/pre>/,
    ]) {
      const region = marker.exec(html)?.[0] ?? '';
      expect(region, file + ' highlighted region').toContain('shiki css-variables');
      expect(region, file + ' highlighted tokens').toContain('class="hc-k"');
    }
    const sourceBlock = /<pre[^>]*id="hero-source-code"[\s\S]*?<\/pre>/.exec(html)?.[0] ?? '';
    const sourceCode = /<code[^>]*>([\s\S]*)<\/code>/.exec(sourceBlock)?.[1] ?? '';
    expect(plainText(sourceCode), file + ' copy source').toBe(heroSource);
  }
  expect(metrics.highlights.en.hostHtml).toContain('shiki css-variables');
  expect(metrics.highlights.en.dsdHtml).toContain('shiki css-variables');
  expect(metrics.highlights.zh.hostHtml).toContain('hc-k');
  expect(metrics.highlights.heroSource).toContain('hc-k');
  expect(metrics.highlights.interopCode).toContain('hc-k');
  expect(readSiteCss()).not.toMatch(/\.shiki[^}]*span[^}]*color/);
});

test('island JS and snapshot formatters select the locale homepage metrics', () => {
  const metrics = {
    ...EMPTY_SITE_METRICS,
    homepage: { pages: 3, javascriptBytes: 1111, gzipBytes: 222 },
    homepageZh: { javascriptBytes: 3333, gzipBytes: 444 },
    hero: {
      en: { hostHtml: '<oe-hero-island lang="en">', dsdHtml: '' },
      zh: { hostHtml: '<oe-hero-island lang="zh">', dsdHtml: '' },
    },
  };
  expect(renderIslandJsHtml(metrics, 'en')).toContain('1,111 B');
  expect(renderIslandJsHtml(metrics, 'en')).toContain('222 B');
  expect(renderIslandJsHtml(metrics, 'zh')).toContain('3,333 B');
  expect(renderIslandJsHtml(metrics, 'zh')).toContain('444 B');
  const snapshotEn = renderSnapshotHtml(metrics, 'en', metrics.hero.en);
  expect(snapshotEn).toContain('1,111 B');
  expect(snapshotEn).toContain('222 B');
  expect(snapshotEn).not.toContain('3,333 B');
  const snapshotZh = renderSnapshotHtml(metrics, 'zh', metrics.hero.zh);
  expect(snapshotZh).toContain('3,333 B');
  expect(snapshotZh).toContain('444 B');
  expect(snapshotZh).not.toContain('1,111 B');
});

test('DSD links only thin component CSS — no inline style, Tailwind or Basecoat sheet', () => {
  const dsd = metrics.hero.en.dsdHtml;
  expect(dsd).toMatch(/<link rel="stylesheet" href="\/assets\/oe-hero-island\.[a-f0-9]+\.css">/);
  expect(dsd).not.toContain('<style');
  expect(dsd).not.toContain('--tw-');
  expect(dsd).not.toContain('tailwindcss');
  const inlineCss = readHeroCss();
  expect(inlineCss).toContain(':host');
  expect(Buffer.byteLength(inlineCss)).toBeLessThan(10_000);
  expect(inlineCss).not.toContain('tailwindcss');
  expect(inlineCss).not.toContain('basecoat');
  expect(inlineCss).not.toContain('--tw-');
  for (const page of ['index.html', 'zh/index.html']) {
    expect(read(page)).toContain(`<link rel="preload" as="style" href="${heroCssHref()}" />`);
  }
  expect(read('core/components/index.html')).not.toContain('oe-hero-island.');
  // Both DSD islands use external stylesheets; no document carries inline CSS.
  const home = read('index.html');
  expect(home).toContain('<link rel="stylesheet" href="/assets/lit-quote.');
  expect(home).not.toContain('<style');
  expect(readSiteCss()).toContain('tailwindcss');
  expect(readSiteCss()).toContain('--oe-brand');
});

test('first-screen and docs never load Lit; docs have no islands and no Lit chunks', () => {
  const en = read('index.html');
  const enGraph = initialScriptGraph(en);
  expect(enGraph.urls.join(' ')).not.toMatch(/lit|island-oe-/);
  expect(enGraph.code).not.toContain('LitElement');
  expect(enGraph.code).not.toContain('lit-html');
  expect(en).not.toMatch(/modulepreload[^>]*href="[^"]*lit/);
  expect(
    scriptTags(en)
      .map((script) => script.src ?? '')
      .filter((src) => /lit/i.test(src)),
  ).toEqual([]);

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
    expect(html, path).not.toMatch(/\/client\/islands\//);
    expect(html, path).not.toMatch(/\/client\/[^"]*\.js/);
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
    'oe-quote-scope',
  ]);
});

test('Basecoat is CSS only: zero Basecoat JavaScript and no old package dependencies in output', () => {
  const files = fileNames(output);
  expect(files.some((file) => /basecoat.*\.js$/i.test(file))).toBe(false);
  const scripts = files.filter((file) => file.endsWith('.js'));
  for (const file of scripts) {
    const source = readFileSync(join(output, file), 'utf8');
    expect(source, file).not.toMatch(/basecoat/i);
    expect(source, file).not.toContain('@openelement/compiler');
  }
  for (const html of [read('index.html'), read('core/components/index.html')]) {
    expect(
      scriptTags(html)
        .map((script) => script.src ?? '')
        .filter((src) => /basecoat/i.test(src)),
    ).toEqual([]);
    expect(html).not.toMatch(/<link[^>]*href="[^"]*basecoat/i);
  }
  const css = readSiteCss();
  expect(css).toContain('.btn');
  expect(css).toContain('.card');
  expect(css).toContain('.tabs');
  expect(css).toContain('.badge');
  expect(css).toContain('--oe-brand');
  expect(css).toContain('@font-face');
  // The on-demand Basecoat subset keeps the used components and drops the
  // unused heavyweight packs.
  expect(css).toContain('.input');
  expect(css).toContain('.kbd');
  expect(css).not.toContain('.alert');
  expect(css).not.toContain('.oe-search-result-badge');
  expect(css).not.toContain('.calendar');
  expect(css).not.toContain('.carousel');
  expect(css).not.toContain('.sidebar');
  expect(css).not.toContain('.toast');
  expect(css).not.toContain('.drawer');
});

test('no page ships inline executable scripts and every page preloads the font', () => {
  for (const page of ledger.pages) {
    const html = read(page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html');
    const executableInline = inlineScriptTags(html).filter(
      (script) => !script.text.trim().startsWith('{"@context":"https://schema.org"'),
    );
    expect(executableInline, page.path + ' inline script').toEqual([]);
    expect(
      scriptTags(html).some(
        (script) =>
          /^\/assets\/preference\.[a-f0-9]+\.js$/.test(script.src ?? '') &&
          script.text.trim() === '',
      ),
      page.path + ' preference script',
    ).toBe(true);
    expect(
      scriptTags(html).some(
        (script) =>
          /^\/assets\/search\.[a-f0-9]+\.js$/.test(script.src ?? '') && script.text.trim() === '',
      ),
      page.path + ' search script',
    ).toBe(true);
    const interPreload =
      '<link rel="preload" href="/assets/inter.woff2" type="font/woff2" as="font" crossorigin="anonymous">';
    const monoPreload =
      '<link rel="preload" href="/assets/jetbrains-mono.woff2" type="font/woff2" as="font" crossorigin="anonymous">';
    expect(html, page.path + ' Inter preload').toContain(interPreload);
    expect(html, page.path + ' JetBrains Mono preload').toContain(monoPreload);
    expect(html, page.path + ' charset first').toMatch(
      /<head>\s*<meta charset="UTF-8">\s*<meta name="viewport"/,
    );
    const cssHref = siteCssHref();
    expect(cssHref, page.path + ' hashed site.css link').toBeTruthy();
    const cssTag = `<link rel="stylesheet" href="${cssHref}">`;
    const cssAt = html.indexOf(cssTag);
    expect(cssAt, page.path + ' site.css link present').toBeGreaterThan(-1);
    const preferenceAt = html.search(
      /<script src="\/assets\/preference\.[a-f0-9]+\.js"><\/script>/,
    );
    expect(html.indexOf(interPreload), page.path + ' Inter preload before CSS').toBeLessThan(cssAt);
    expect(html.indexOf(monoPreload), page.path + ' Mono preload before CSS').toBeLessThan(cssAt);
    expect(preferenceAt, page.path + ' preference before CSS').toBeGreaterThan(-1);
    expect(preferenceAt, page.path + ' preference before CSS').toBeLessThan(cssAt);
  }
});

test('header/footer, exact language alternates and docs navigation are server-rendered', () => {
  const doc = read('core/components/index.html');
  expect(doc).toContain('href="/zh/core/components/"');
  expect(doc).toContain('aria-current="page"');
  expect(doc).toContain('oe-header');
  expect(doc).toContain('oe-footer');
  expect(doc).toContain('data-theme-toggle');
  expect(doc).toContain('data-theme-system');
  expect(doc).toContain('<doc-search');
  expect(doc).toContain('data-search-fallback');
  const zhDoc = read('zh/core/components/index.html');
  expect(zhDoc).toContain('href="/core/components/"');
  expect(zhDoc).toContain('lang="zh"');
  const home = read('index.html');
  expect(home).toContain('href="/zh/"');
  expect(read('zh/index.html')).toContain('href="/"');
});

test('homepage and first-layer docs contain no retired layer vocabulary', () => {
  const retiredLayer = /\bT[0-3]\b|Nitro|Hono|Open Props/;
  const retiredApi = /definePage|defineIslandConfig|openPipeline|@openelement\/ui/;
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
      'blog/why-build-a-new-web-components-framework',
    ].flatMap((path) => [path + '/index.html', 'zh/' + path + '/index.html']),
  ];
  for (const page of pages) {
    const html = read(page);
    const match = retiredLayer.exec(html);
    expect(match?.[0], `${page} contains ${match?.[0]}`).toBeUndefined();
    const apiMatch = retiredApi.exec(html);
    expect(apiMatch?.[0], `${page} contains ${apiMatch?.[0]}`).toBeUndefined();
  }
});

test('homepage links point at real documentation, reference and project pages', () => {
  const en = read('index.html');
  for (const href of [
    '/docs/',
    '/start/getting-started/',
    '/start/tutorial/',
    '/core/components/',
    '/reference/',
    '/reference/element/',
    '/guides/interop/',
    '/changelog/',
  ]) {
    expect(en, href).toContain('href="' + href + '"');
  }
  expect(en).not.toContain('href="/examples/"');
  expect(en).not.toContain('tree/main/examples');
  expect(en).not.toContain('ADR-0200');
  expect(en).not.toContain('public-interface-snapshot.json');
  const zh = read('zh/index.html');
  for (const href of [
    '/zh/docs/',
    '/zh/start/getting-started/',
    '/zh/start/tutorial/',
    '/zh/core/components/',
    '/zh/reference/',
    '/zh/reference/element/',
    '/zh/guides/interop/',
    '/zh/changelog/',
  ]) {
    expect(zh, href).toContain('href="' + href + '"');
  }
  expect(zh).not.toContain('href="/zh/examples/"');
});

test('theme preference runs before first paint and all internal links resolve', () => {
  const home = read('index.html');
  const preference = home.search(/<script src="\/assets\/preference\.[a-f0-9]+\.js"><\/script>/);
  const colorScheme = home.indexOf('<meta name="color-scheme" content="light dark">');
  const body = home.indexOf('<body>');
  expect(preference).toBeGreaterThan(-1);
  expect(preference).toBeLessThan(body);
  expect(colorScheme).toBeGreaterThan(-1);
  expect(colorScheme).toBeLessThan(preference);
  const search = home.search(/<script defer src="\/assets\/search\.[a-f0-9]+\.js"><\/script>/);
  expect(search).toBeGreaterThan(-1);
  expect(search).toBeLessThan(body);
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

test('the old site chrome is restored: Docs/Blog header, locale→search→theme→GitHub→menu, footer with Discussions', () => {
  const home = read('index.html');
  const header = home.slice(home.indexOf('<header'), home.indexOf('</header>'));
  expect(header).toContain('class="oe-header');
  expect(header).toContain('class="oe-brand');
  expect(header).toContain('openElement');
  // The old header carries only Docs and Blog.
  expect(header).toContain('>Docs</a>');
  expect(header).not.toContain('>Examples</a>');
  expect(header).toContain('>Blog</a>');
  expect(header).not.toContain('>Core</a>');
  expect(header).not.toContain('>Guides</a>');
  expect(header).not.toContain('>Reference</a>');
  expect(header).toContain('href="/docs/"');
  expect(header).toContain('href="/blog/"');
  // Right-side visual order from the old screenshots:
  // locale → search(⌘K) → theme controls → GitHub → mobile menu.
  const order = [
    'class="oe-lang',
    '<doc-search',
    'data-theme-toggle',
    'data-theme-system',
    'aria-label="GitHub repository (opens in new tab)"',
    'oe-site-menu',
  ].map((needle) => header.indexOf(needle));
  for (const position of order) expect(position).toBeGreaterThan(-1);
  expect([...order].sort((a, b) => a - b)).toEqual(order);

  const footer = home.slice(home.indexOf('<footer'), home.indexOf('</footer>'));
  expect(footer).toContain('class="oe-footer');
  expect(footer).toContain('class="oe-footer-label');
  expect(footer).toContain('>Docs</p>');
  expect(footer).toContain('>Project</p>');
  for (const href of [
    '/docs/',
    '/start/getting-started/',
    '/reference/',
    '/errors/',
    '/blog/',
    '/changelog/',
    '/contributing/',
    '/roadmap/',
  ]) {
    expect(footer, href).toContain('href="' + href + '"');
  }
  expect(footer).toContain('MIT License');
  expect(footer).toContain('href="https://github.com/open-element/openelement/discussions"');
  expect(footer).toContain('GitHub Discussions');
  // The old footer keeps its compact link set; /docs/ carries examples and
  // llms.txt instead.
  expect(footer).not.toContain('Agent contract');
  expect(footer).not.toContain('llms.txt');
  expect(footer).not.toContain('Oros 0.2.2');
  const docsHub = read('docs/index.html');
  expect(docsHub).toContain('https://github.com/open-element/openelement');
  expect(docsHub).toContain('https://github.com/open-element/openelement/discussions');
  expect(docsHub).toContain('Examples in the repository');
  expect(docsHub).not.toContain('href="/examples/"');
  expect(docsHub).toContain('llms.txt');
  const docsBreadcrumb = /<nav class="oe-doc-breadcrumb[\s\S]*?<\/nav>/.exec(docsHub)?.[0] ?? '';
  expect(docsBreadcrumb).toContain('>Docs<');
  expect(docsBreadcrumb).toContain('href="/docs/"');
  const zhDocsBreadcrumb =
    /<nav class="oe-doc-breadcrumb[\s\S]*?<\/nav>/.exec(read('zh/docs/index.html'))?.[0] ?? '';
  expect(zhDocsBreadcrumb).toContain('>手册<');
  expect(zhDocsBreadcrumb).toContain('href="/zh/docs/"');

  // The old homepage IA: release chip, two-line display title, install command,
  // glossary, product window, evidence strip, three steps, closing band.
  expect(home).toContain('oe-release badge');
  expect(home).toContain('oe-hero-title');
  expect(home).toContain('id="home-install-command"');
  expect(home).not.toContain('oe-gloss');
  expect(home).toContain('oe-window');
  expect(home).toContain('oe-evidence');
  expect(home).toContain('oe-steps');
  expect(home).toContain('oe-next-grid');
  expect(home).toContain('id="home-live-demo"');
  expect(home).toContain('data-copy-target="home-install-command"');
  expect(home).toContain('data-copy-target="hero-source-code"');
  expect(home).toContain('data-source-toggle="hero-source-view"');
  expect(home).toContain('data-theme-demo');
  // JS-only controls are revealed by html[data-js] from preference.js on the
  // first paint, never by a deferred `hidden` toggle in search.js.
  expect(home).not.toMatch(/data-copy-target="home-install-command"[^>]*hidden/);
  const homeCss = readSiteCss();
  expect(homeCss).toContain('html:not([data-js]) [data-copy-target]');
  expect(homeCss).toContain('html:not([data-js]) [data-source-toggle]');
  expect(homeCss).toContain('html:not([data-js]) [data-ref-filter]');
  expect(homeCss).not.toContain('oe-xray-tabs');
  expect(homeCss).toContain('.xray-tab-input:checked+.xray-tab-label');
  expect(homeCss).toContain('.xray-tab-input:focus-visible+.xray-tab-label');
  expect(homeCss).toContain('.xray-root:has(#xray-tab-source:checked) [data-xray-panel=source]');
  expect(homeCss).toContain(
    '.xray-root:has(#xray-snapshot-toggle:checked) .xray-snapshot{display:grid}',
  );
  expect(homeCss).not.toContain('html:not([data-js]) .xray-tabs');
  expect(homeCss).toContain('font-family:Inter Fallback');
  expect(homeCss).toContain('font-family:JetBrains Mono Fallback');
  expect(homeCss).toContain('size-adjust:107.12%');
  expect(homeCss).toContain('font-display:optional');
  expect(homeCss).toContain('.oe-range{accent-color:var(--foreground);cursor:pointer}');
});

test('the zh locale switch stays short on narrow screens and links to the mirrored page', () => {
  // English pages keep 中文; Chinese pages carry the full label plus the short
  // EN label shown by the mobile media rule.
  expect(read('index.html')).toContain('<span>中文</span></a>');
  const zhHome = read('zh/index.html');
  expect(zhHome).toContain(
    '<span class="oe-locale-full">English</span><span class="oe-locale-short">EN</span>',
  );
  expect(zhHome).toContain('href="/"');
  expect(zhHome).toContain('hreflang="en"');
});

test('docs and reference use the old three-column reading shell with a rail and native disclosures', () => {
  const doc = read('core/components/index.html');
  expect(doc).toContain('class="oe-doc-shell');
  expect(doc).toContain('class="oe-doc-sidebar');
  expect(doc).toContain('class="oe-doc-rail');
  expect(doc).toContain('class="oe-rail-label');
  expect(doc).toContain('On this page');
  expect(doc).toContain('class="oe-doc-breadcrumb');
  expect(doc).toContain('class="oe-doc-title');
  expect(doc).toContain('<details class="oe-doc-sidebar');
  expect(doc).toContain('class="oe-doc-sidebar-summary');
  expect(doc).not.toContain('oe-mobile-nav');
  // Single responsive sidebar DOM: the documentation nav appears once.
  expect(doc.split('class="oe-doc-nav"').length - 1).toBe(1);
  expect(doc).toContain('class="oe-rail-mobile');
  expect(doc).toContain('data-rail-link');
  expect(doc).toContain('href="#declare-an-interactive-component"');
  expect(doc).toContain('class="oe-doc-pager');
  expect(doc).toContain('class="oe-nav-group-label');
  expect(doc).not.toContain('<h2 class="oe-nav-group-label"');
  expect(doc).toContain('id="page-outline"');
  expect(doc).not.toMatch(/id="(?:start|page-outline)"[^>]*(?:tabindex="-1"|aria-hidden="true")/);
  expect(doc).toContain('aria-label="Navigation menu"');
  // The first heading in the document is the page H1, not a sidebar label.
  const firstHeading = /<h[1-6][^>]*>/.exec(doc)?.[0] ?? '';
  expect(firstHeading).toContain('<h1');
  // Old sidebar groups in order: Start / Core / Guides / Reference / Project.
  const groups = [...doc.matchAll(/oe-nav-group-label[^>]*>([^<]+)</g)].map((match) => match[1]);
  expect(groups.slice(0, 5)).toEqual(['Start', 'Core', 'Guides', 'Reference', 'Project']);
  expect(groups).not.toContain('Blog');
  // Project group order: Roadmap, Changelog, Contributing.
  const projectStart = doc.indexOf('>Project<');
  const project = doc.slice(projectStart, doc.indexOf('</nav>', projectStart));
  expect(project.indexOf('href="/roadmap/"')).toBeLessThan(project.indexOf('href="/changelog/"'));
  expect(project.indexOf('href="/changelog/"')).toBeLessThan(
    project.indexOf('href="/contributing/"'),
  );
  expect(doc).not.toContain('oe-nav-archive');
  expect(doc).not.toContain('/guides/migration/beta2/');
  // The blog article is not a docs sidebar entry.
  expect(doc).not.toContain('href="/blog/why-build-a-new-web-components-framework/"');
  const zhDoc = read('zh/core/components/index.html');
  expect(zhDoc).toContain('本页目录');
  expect(zhDoc).toContain('浏览文档');
  expect(zhDoc).toContain('项目');
  expect(zhDoc).toContain('aria-label="导航菜单"');
  expect(doc).toContain('Composition guidance');
  expect(doc).toContain('Pure HTML/CSS zero-JS controls first');
  expect(doc).toContain('controllers are an escape hatch');
  expect(zhDoc).toContain('组合指南');
  expect(zhDoc).toContain('优先使用纯 HTML/CSS 零 JS 控件');
  expect(zhDoc).toContain('逃生舱');
  const groupLinks = (html: string, label: string): string[] => {
    const nav = /<nav class="oe-doc-nav"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
    const start = nav.indexOf('>' + label + '</p>');
    if (start === -1) return [];
    const section = nav.slice(start).split('</section>')[0] ?? '';
    return [...section.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!);
  };
  expect(groupLinks(doc, 'Start')).toEqual(['/start/getting-started/', '/start/tutorial/']);
  expect(groupLinks(doc, 'Core')).toEqual(['/core/components/', '/core/routing/']);
  expect(groupLinks(doc, 'Guides')).toEqual([
    '/guides/forms/',
    '/guides/styling/',
    '/guides/security/',
    '/guides/deployment/',
    '/guides/interop/',
    '/guides/cli-and-config/',
    '/guides/compare/',
    '/guides/faq/',
  ]);
  expect(groupLinks(doc, 'Reference')).toEqual([
    '/reference/',
    '/reference/element/',
    '/reference/router/',
    '/errors/',
  ]);
  expect(groupLinks(doc, 'Project')).toEqual(['/roadmap/', '/changelog/', '/contributing/']);
  const zhDocs = read('zh/docs/index.html');
  const zhNav = /<nav class="oe-doc-nav"[\s\S]*?<\/nav>/.exec(zhDocs)?.[0] ?? '';
  expect(zhNav).not.toContain('href="/zh/docs/"');
  expect(groupLinks(zhDocs, '开始')).toEqual(['/zh/start/getting-started/', '/zh/start/tutorial/']);
  const zhStart = /<p class="oe-nav-group-label[^>]*>开始<\/p>([\s\S]*?)<\/section>/.exec(
    zhDocs,
  )?.[1];
  expect(zhStart).toBeTruthy();
  expect(zhStart!.indexOf('快速开始')).toBeLessThan(zhStart!.indexOf('教程'));

  const reference = read('reference/element/index.html');
  expect(reference).toContain('class="oe-reference');
  expect(reference).toContain('data-ref-filter');
  expect(reference).toContain('data-ref-input');
  expect(reference).toContain('class="oe-ref-jumps');
  expect(reference).toContain('class="oe-ref-topic');
  expect(reference).toContain('id="api-element"');
  expect(reference).toContain('id="api-element-reactivity"');
  expect(reference).toContain('data-symbol="defineelement"');
  expect(reference).toContain('data-symbol="emit"');
  expect(reference).toContain('data-symbol="emitoptions"');
  expect(reference).toContain('>EmitOptions<');
  expect(reference).toContain('class="oe-reference-list');
  expect(reference).toContain('href="#api-element-reactivity"');
  for (const topic of ['reactivity', 'lifecycle', 'context-forms', 'html', 'layer2']) {
    expect(reference, topic).toContain(`data-ref-topic="${topic}"`);
  }
  expect(reference).toContain('Reactivity &amp; Signals');
  expect(reference).toContain('See guide →');
  expect(reference).toContain('href="/core/components/"');
  expect(reference).toContain('href="/guides/forms/"');
  expect(reference).toContain('href="/guides/interop/"');
  // The seven previously missing public entries are listed.
  for (const entry of [
    '@openelement/element/css-modules',
    '@openelement/element/jsx-runtime',
    '@openelement/element/jsx-dev-runtime',
    '@openelement/element/html',
    '@openelement/element/vite',
    '@openelement/element/package',
  ]) {
    expect(reference, entry).toContain(entry);
  }
  const routerReference = read('reference/router/index.html');
  for (const entry of [
    '@openelement/router/hono',
    '@openelement/router/lit',
    '@openelement/router/lit/hydrate',
    '@openelement/router/vite/http',
  ]) {
    expect(routerReference, entry).toContain(entry);
  }
  for (const symbol of [
    'SiteHeadOptions',
    'ErrorBoundaryProps',
    'RouteHead',
    'FormProps',
    'IslandUsage',
    'HydrateStrategy',
    'StructuredDataEntry',
    'OpenElementOptions',
    'ExternalIslandOption',
    'createOpenElementHandler',
  ]) {
    expect(routerReference, symbol).toContain('>' + symbol + '<');
  }
  for (const topic of ['config', 'routing', 'forms', 'ssr', 'cli']) {
    expect(routerReference, topic).toContain(`data-ref-topic="${topic}"`);
  }
  expect(routerReference).toContain('Configuration &amp; Plugins');
  expect(routerReference).toContain('SSR &amp; Adapters (Lit)');
  expect(routerReference).toContain('href="/guides/cli-and-config/"');
  expect(routerReference).toContain('href="/errors/"');
  const zhReference = read('zh/reference/element/index.html');
  expect(zhReference).toContain('响应式与 Signal');
  expect(zhReference).toContain('创建 Element 暴露的带品牌标记的可写 signal。');
  expect(zhReference).toContain('href="/zh/core/components/"');
  expect(zhReference).toContain('查看指南 →');
  expect(zhReference).not.toContain('Create a branded derived signal.');
  expect(zhReference).not.toContain('Provide a plain protocol value');
  expect(zhReference).not.toContain('Publish multiple writes as one reactive transaction.');
  expect(zhReference).not.toContain('Compiler-recognized EVENT-DISPATCH intrinsic');
  const zhRouterReference = read('zh/reference/router/index.html');
  expect(zhRouterReference).toContain('配置与插件');
  expect(zhRouterReference).toContain('创建完整的 OpenElement Vite 插件集合');
  expect(zhRouterReference).toContain('href="/zh/guides/cli-and-config/"');
  expect(zhRouterReference).not.toContain('Options for the `openElement()` unified Vite entry');
  expect(zhRouterReference).not.toContain('Stable diagnostic identifiers exposed by Router.');
  const llms = read('llms.txt');
  for (const symbol of ['OpenElementOptions', 'ErrorBoundaryProps', 'RouteHead', 'EmitOptions']) {
    expect(llms, 'llms.txt ' + symbol).toContain('- ' + symbol + ' —');
  }
  expect(llms).toContain('https://openelement.org/guides/compare/');
  expect(llms).toContain('https://openelement.org/guides/faq/');
  expect(llms).toContain('https://openelement.org/errors/');
  expect(llms).not.toContain('/reference/errors');
  expect(llms).toContain('- OEC9043');
  expect(llms).toContain('- OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED');
  const errors = read('errors/index.html');
  expect(errors).toContain('class="oe-error-guide"');
  expect(errors).toContain('data-error-family="compiler"');
  expect(errors).toContain('OE-ROUTE-006');
  for (const code of [
    'OEC9043',
    'OEC9050',
    'OEC9051',
    'OEC9052',
    'OEC9053',
    'OEC9054',
    'OEC9055',
    'OEC9056',
    'OEC9057',
    'OEC9058',
    'OE-ROUTE-001',
    'OE-ROUTE-006',
    'OE-ROUTE-010',
    'OE-MIGRATE-001',
    'OE-MIGRATE-002',
    'OE_MIGRATE_SIDECAR_INVALID',
    'OE_CSRF_INVALID_ALLOWED_ORIGIN',
    'OE_FORM_UNCOMPILED',
    'OE_SSG_CSP_META_UNSUPPORTED',
    'OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED',
  ]) {
    expect(errors, code).toContain(`id="${code}"`);
    expect(errors, code).toContain(`href="#${code}"`);
  }
  expect(errors).toContain('Cause');
  expect(errors).toContain('Fix');
  expect(errors).toContain('Before');
  expect(errors).toContain('After');
  expect(errors).toContain('class="oe-error-diff');
  const zhErrors = read('zh/errors/index.html');
  expect(zhErrors).toContain('原因');
  expect(zhErrors).toContain('修复');
  expect(zhErrors).toContain('修复前');
  expect(zhErrors).toContain('修复后');
  expect(zhErrors).toContain('id="OEC9043"');
  expect(zhErrors).toContain('id="OE_CSRF_INVALID_ALLOWED_ORIGIN"');
  expect(zhErrors).toContain('class="oe-error-diff');
  // Reference descriptions/signatures stay at a readable measure.
  expect(reference).toContain('max-w-[70ch]');
});

test('the old IA pages exist in both locales with unique titles and the blog moved under /blog/', () => {
  for (const route of [
    'docs',
    'blog',
    'blog/why-build-a-new-web-components-framework',
    'changelog',
    'contributing',
    'roadmap',
    'reference',
    'errors',
  ]) {
    for (const prefix of ['', 'zh/']) {
      const html = read(prefix + route + '/index.html');
      expect(html, prefix + route).toContain('data-pagefind-body');
      expect(html, prefix + route).toContain('oe-doc-shell');
      expect(html, prefix + route).toContain('oe-header');
      expect(html, prefix + route).toContain('oe-footer');
    }
  }
  expect(
    ledger.pages.some(
      (page) => page.path === '/guides/updates/why-build-a-new-web-components-framework',
    ),
  ).toBe(false);
  expect(
    existsSync(join(output, 'guides/updates/why-build-a-new-web-components-framework/index.html')),
  ).toBe(false);
  expect(read('blog/index.html')).toContain(
    'href="/blog/why-build-a-new-web-components-framework/"',
  );
  const docs = read('docs/index.html');
  expect(docs).toContain('>Glossary<');
  for (const term of ['Island', 'Declarative Shadow DOM (DSD)', 'Hydration']) {
    expect(docs, 'glossary ' + term).toContain(term);
  }
  const zhDocsPage = read('zh/docs/index.html');
  expect(zhDocsPage).toContain('术语表');
  for (const term of ['交互岛', '声明式 Shadow DOM', '水合']) {
    expect(zhDocsPage, 'zh glossary ' + term).toContain(term);
  }
  for (const href of [
    '/start/getting-started/',
    '/start/tutorial/',
    '/core/components/',
    '/core/routing/',
    '/guides/styling/',
    '/guides/forms/',
    '/guides/security/',
    '/guides/deployment/',
    '/guides/interop/',
    '/guides/cli-and-config/',
    '/guides/compare/',
    '/guides/faq/',
    '/reference/',
    '/errors/',
  ]) {
    expect(docs, href).toContain('href="' + href + '"');
  }
  expect(docs).not.toContain('href="/examples/"');
  expect(docs).toContain('https://github.com/open-element/openelement/discussions');
  expect(read('zh/docs/index.html')).not.toContain('href="/zh/examples/"');
  expect(read('zh/docs/index.html')).toContain(
    'https://github.com/open-element/openelement/discussions',
  );
  for (const [route, section] of [
    ['blog', '/blog/'],
    ['changelog', '/changelog/'],
    ['contributing', '/contributing/'],
    ['roadmap', '/roadmap/'],
    ['reference', '/reference/'],
    ['errors', '/errors/'],
  ] as const) {
    const breadcrumb =
      /<nav class="oe-doc-breadcrumb[\s\S]*?<\/nav>/.exec(read(route + '/index.html'))?.[0] ?? '';
    expect(breadcrumb, route + ' breadcrumb').toContain('href="' + section + '"');
    expect(breadcrumb, route + ' breadcrumb').not.toContain('href="/docs/"');
  }
  expect(read('zh/blog/index.html')).toContain('href="/zh/blog/"');
  expect(read('zh/errors/index.html')).not.toContain('带类型签名');
  expect(read('zh/errors/index.html')).not.toContain('带签名');
  expect(read('zh/docs/index.html')).not.toContain('处理建议');
  expect(read('blog/index.html')).toContain('0 B first-paint framework JS');
  expect(read('zh/blog/index.html')).toContain('首屏 0 B 框架 JS');
  const changelog = read('changelog/index.html');
  expect(changelog).toContain('1.0.0-beta.3');
  expect(changelog).toContain('CHANGELOG.md');
  expect(changelog).toContain('Oros 0.2.2');
  const contributing = read('contributing/index.html');
  expect(contributing).toContain('pnpm install --frozen-lockfile');
  expect(contributing).toContain('git commit -s');
  expect(contributing).toContain('https://github.com/open-element/openelement/discussions');
  expect(read('zh/contributing/index.html')).toContain(
    'https://github.com/open-element/openelement/discussions',
  );
  const roadmap = read('roadmap/index.html');
  expect(roadmap).not.toMatch(
    /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/,
  );
  expect(roadmap).toContain('does not promise dates');
  const referenceIndex = read('reference/index.html');
  expect(referenceIndex).toContain('href="/reference/element/"');
  expect(referenceIndex).toContain('href="/reference/router/"');
  expect(referenceIndex).toContain('href="/errors/"');
  const errorHub = read('errors/index.html');
  expect(errorHub).toContain('OE-ROUTE-006');
  expect(errorHub).not.toContain('href="/reference/errors');
  expect(read('zh/errors/index.html')).not.toContain('href="/zh/reference/errors');
});

test('compare and FAQ guides ship in both locales through the docs sidebar, docs page and sitemap', () => {
  const expectations = [
    [
      'guides/compare/index.html',
      [
        'Compare openElement',
        'Astro',
        'SvelteKit',
        'Remix / React Router',
        'Lit',
        'When to choose openElement',
        'When to choose Astro instead',
        'When to choose Lit instead',
      ],
      [],
    ],
    [
      'zh/guides/compare/index.html',
      [
        '对比 openElement',
        'Astro',
        'SvelteKit',
        'Remix / React Router',
        'Lit',
        '何时选择 openElement',
        '何时改选 Astro',
        '何时改选 Lit',
      ],
      [],
    ],
    [
      'guides/faq/index.html',
      [
        'FAQ',
        'Why Web Components?',
        'Light DOM vs Shadow DOM?',
        'Do I need',
        'How big is the runtime?',
        'Beta 4 → 1.0',
        'Where do I ask questions',
        'defineElement',
      ],
      [],
    ],
    [
      'zh/guides/faq/index.html',
      [
        '常见问题',
        '为什么选择 Web Components',
        '用 Light DOM 还是 Shadow DOM',
        'defineElement',
        '运行时有多大',
        'Beta 4 → 1.0',
        'GitHub Discussions',
      ],
      [],
    ],
  ] as const;
  for (const [file, required, optional] of expectations) {
    const html = read(file);
    for (const text of required) expect(html, `${file} contains ${text}`).toContain(text);
    for (const text of optional) expect(html, `${file} contains ${text}`).toContain(text);
    expect(html, file + ' topic/faq content').toMatch(/<h2/);
  }
  const sitemap = read('sitemap.xml');
  for (const path of [
    '/guides/compare/',
    '/guides/faq/',
    '/zh/guides/compare/',
    '/zh/guides/faq/',
  ]) {
    expect(sitemap, path).toContain(path);
  }
  for (const [file, prefix] of [
    ['docs/index.html', ''],
    ['zh/docs/index.html', '/zh'],
  ] as const) {
    const html = read(file);
    expect(html, file).toContain(`href="${prefix}/guides/compare/"`);
    expect(html, file).toContain(`href="${prefix}/guides/faq/"`);
  }
  const zhDocs = read('zh/docs/index.html');
  expect(zhDocs).toContain('href="/zh/guides/compare/"');
  expect(zhDocs).toContain('href="/zh/guides/faq/"');
});

test('doc pages link to their exact GitHub source and synthetic pages link to their generator', () => {
  const doc = read('core/components/index.html');
  expect(doc).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/content/core/components.md"',
  );
  expect(doc).toContain('Edit this page on GitHub');
  const zhDoc = read('zh/core/components/index.html');
  expect(zhDoc).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/content/core/components.zh.md"',
  );
  expect(zhDoc).toContain('在 GitHub 上编辑此页');
  expect(read('reference/element/index.html')).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/reference.ts"',
  );
  expect(read('errors/index.html')).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/error-guide.ts"',
  );
  expect(read('zh/errors/index.html')).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/error-guide.ts"',
  );
  expect(read('contributing/index.html')).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/components/site-pages.tsx"',
  );
  expect(read('guides/compare/index.html')).toContain(
    'href="https://github.com/open-element/openelement/edit/main/www/content/guides/compare.md"',
  );
  expect(read('404.html')).not.toContain('Edit this page on GitHub');
});

test('every page carries page-specific Open Graph, Twitter, canonical, hreflang and unique titles', () => {
  const pages = [
    ['index.html', 'https://openelement.org/', 'en'],
    ['zh/index.html', 'https://openelement.org/zh/', 'zh-CN'],
    ['core/components/index.html', 'https://openelement.org/core/components/', 'en'],
    ['zh/core/components/index.html', 'https://openelement.org/zh/core/components/', 'zh-CN'],
    ['reference/element/index.html', 'https://openelement.org/reference/element/', 'en'],
    ['guides/compare/index.html', 'https://openelement.org/guides/compare/', 'en'],
    ['guides/faq/index.html', 'https://openelement.org/guides/faq/', 'en'],
    ['zh/guides/compare/index.html', 'https://openelement.org/zh/guides/compare/', 'zh-CN'],
    ['zh/guides/faq/index.html', 'https://openelement.org/zh/guides/faq/', 'zh-CN'],
    ['zh/errors/index.html', 'https://openelement.org/zh/errors/', 'zh-CN'],
    ['docs/index.html', 'https://openelement.org/docs/', 'en'],
    [
      'blog/why-build-a-new-web-components-framework/index.html',
      'https://openelement.org/blog/why-build-a-new-web-components-framework/',
      'en',
    ],
    [
      'zh/blog/why-build-a-new-web-components-framework/index.html',
      'https://openelement.org/zh/blog/why-build-a-new-web-components-framework/',
      'zh-CN',
    ],
    ['reference/index.html', 'https://openelement.org/reference/', 'en'],
    ['errors/index.html', 'https://openelement.org/errors/', 'en'],
  ] as const;
  const titles = new Set<string>();
  for (const [file, canonical, selfHreflang] of pages) {
    const html = read(file);
    const title = /<meta property="og:title" content="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(title, file + ' og:title').not.toBe('');
    expect(title, file + ' og:title is page-specific').not.toBe('OpenElement');
    titles.add(title);
    expect(html, file + ' og:description').toMatch(
      /<meta property="og:description" content="[^"]{20,}"/,
    );
    expect(html, file + ' og:url').toContain(
      '<meta property="og:url" content="' + canonical + '">',
    );
    expect(html, file + ' og:image').toContain(
      '<meta property="og:image" content="https://openelement.org/brand/og-default.png">',
    );
    expect(html, file + ' twitter:card').toContain('name="twitter:card"');
    expect(html, file + ' twitter:title').toContain('name="twitter:title"');
    expect(html, file + ' canonical').toContain('<link rel="canonical" href="' + canonical + '">');
    expect(html, file + ' self hreflang').toContain(
      'href="' + canonical + '" hreflang="' + selfHreflang + '"',
    );
    expect(html, file + ' x-default').toContain('hreflang="x-default"');
    expect(html, file + ' color-scheme').toContain('name="color-scheme"');
  }
  expect(titles.size).toBe(pages.length);

  // Every generated page (not only the sample above) has a unique <title>.
  const byTitle = new Map<string, string[]>();
  for (const page of ledger.pages) {
    const file = page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html';
    const title = /<title>([^<]*)<\/title>/.exec(read(file))?.[1] ?? '';
    byTitle.set(title, [...(byTitle.get(title) ?? []), file]);
  }
  for (const [title, files] of byTitle) {
    expect(files, `duplicate title ${JSON.stringify(title)}`).toHaveLength(1);
  }
});

test('the 404 document shares the site chrome, stays out of the ledger, and has valid metadata and links', () => {
  expect(ledger.pages.some((page) => page.path === '/404')).toBe(false);
  expect(read('sitemap.xml')).not.toContain('/404');
  const notFound = read('404.html');
  expect(notFound).toContain('name="robots" content="noindex"');
  expect(notFound).not.toContain('rel="canonical"');
  expect(notFound).not.toContain('og:url');
  expect(notFound).toContain('Page not found');
  expect(notFound).toContain('class="oe-header');
  expect(notFound).toContain('class="oe-footer');
  expect(notFound).toContain('>Docs</a>');
  expect(notFound).toContain('>Blog</a>');
  expect(notFound).toContain('href="/zh/"');
  expect(notFound).not.toContain('/zh/404');
  expect(notFound).toContain('data-search-fallback');
  expect(notFound).toContain('class="skip-link" href="#main-content"');
  expect(notFound).toContain('og:title');
  expect(notFound).toContain('twitter:card');
  expect(notFound).toContain('favicon.svg');
  expect(notFound).not.toContain('<!--OE_HEADER-->');
  expect(notFound).not.toContain('<!--OE_FOOTER-->');
});

test('internal links use the canonical trailing-slash form, resolve, and every hash has a target', () => {
  const pages = ledger.pages.map((page) => ({
    path: page.path,
    html: read(page.path === '/' ? 'index.html' : page.path.slice(1) + '/index.html'),
  }));
  pages.push({ path: '/404', html: read('404.html') });
  const ids = new Map<string, Set<string>>();
  const fileFor = (url: string) => {
    if (url === '/' || url === '/404') return url === '/' ? 'index.html' : '404.html';
    if (url.endsWith('/')) return url.slice(1) + 'index.html';
    if (/\.[a-z0-9]+$/i.test(url)) return url.slice(1);
    return url.slice(1) + '/index.html';
  };
  for (const page of pages) {
    const file = fileFor(page.path);
    ids.set(file, new Set([...page.html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]!)));
  }
  for (const page of pages) {
    for (const match of page.html.matchAll(/href="(\/[^"]*)"/g)) {
      const href = match[1]!;
      if (href.startsWith('//')) continue;
      const [urlPart, hash] = href.split('#');
      if (/\.[a-z0-9]+(?:\?|$)/i.test(urlPart)) continue;
      expect(urlPart, `${page.path} links to ${href}`).toMatch(/\/$/);
      const targetFile = fileFor(decodeURIComponent(urlPart));
      expect(existsSync(join(output, targetFile)), `${page.path} -> ${href}`).toBe(true);
      if (hash) {
        expect(ids.get(targetFile)?.has(decodeURIComponent(hash)), `${page.path} -> ${href}`).toBe(
          true,
        );
      }
    }
  }
});

test('_headers covers immutable assets, brand caching and security; error aliases redirect 301', () => {
  const headers = read('_headers');
  expect(headers).toMatch(/\/assets\/\*\s*\n\s+Cache-Control: public, max-age=31536000, immutable/);
  expect(headers).toMatch(/\/brand\/\*\s*\n\s+Cache-Control: public, max-age=604800/);
  expect(headers).toMatch(/\/_redirects\s*\n\s+Cache-Control: no-store/);
  expect(headers).not.toContain('/preference.js');
  expect(headers).not.toContain('/search.js');
  const redirects = read('_redirects');
  const rules = redirects
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/));
  expect(rules).toEqual([
    ['/reference/errors', '/errors/', '301'],
    ['/reference/errors/', '/errors/', '301'],
    ['/zh/reference/errors', '/zh/errors/', '301'],
    ['/zh/reference/errors/', '/zh/errors/', '301'],
  ]);
});

test('site scripts split into first-frame boot, deferred controls and a sub-1 KB lazy search trigger', () => {
  const home = read('index.html');
  const preferenceSrc = /<script src="(\/assets\/preference\.[a-f0-9]+\.js)"><\/script>/.exec(
    home,
  )?.[1];
  const controlsSrc = /<script defer src="(\/assets\/controls\.[a-f0-9]+\.js)"><\/script>/.exec(
    home,
  )?.[1];
  const searchSrc = /<script defer src="(\/assets\/search\.[a-f0-9]+\.js)"><\/script>/.exec(
    home,
  )?.[1];
  expect(preferenceSrc).toBeTruthy();
  expect(controlsSrc).toBeTruthy();
  expect(searchSrc).toBeTruthy();
  const preference = read(preferenceSrc!.slice(1));
  const controls = read(controlsSrc!.slice(1));
  const search = read(searchSrc!.slice(1));
  // The blocking script is only the first-frame theme sync and stays tiny.
  expect(Buffer.byteLength(preference)).toBeLessThan(600);
  expect(preference).not.toContain('//');
  expect(preference).toContain('open-theme');
  expect(preference).toContain('color-scheme');
  expect(preference).not.toContain('addEventListener');
  expect(preference).not.toContain('DOMContentLoaded');
  expect(preference).not.toContain('data-theme-toggle');
  // Deferred controls own theme wiring, copy buttons, rail and reference filter.
  expect(controls).toContain('open-theme');
  expect(controls).not.toContain('/*');
  expect(controls).toContain('data-theme-toggle');
  expect(controls).toContain('data-theme-system');
  expect(controls).toContain('data-copy-target');
  expect(controls).toContain('data-ref-filter');
  // The eager trigger is under 1 KB and lazy-imports the hashed dialog module.
  expect(search).toContain('doc-search');
  expect(search).toContain('search-dialog.');
  expect(Buffer.byteLength(search)).toBeLessThanOrEqual(1100);
  const dialogSrc = /\/assets\/(search-dialog\.[a-f0-9]+\.js)/.exec(search)?.[1];
  expect(dialogSrc).toBeTruthy();
  const dialog = read('assets/' + dialogSrc!);
  expect(dialog).toContain('oe-search-dialog');
  expect(dialog).toContain('pagefind');
  expect(dialog).toContain('aria-live');
  expect(dialog.length).toBeLessThan(10_000);
  expect(home).not.toContain('<script defer src="/assets/search-dialog.');
  expect(search).toContain('doc-search');
  // Raw commented sources never ship from public/.
  expect(existsSync(join(output, 'preference.js'))).toBe(false);
  expect(existsSync(join(output, 'controls.js'))).toBe(false);
  expect(existsSync(join(output, 'search.js'))).toBe(false);
  expect(existsSync(join(output, 'search-dialog.js'))).toBe(false);
  expect(read('_headers')).toMatch(
    /\/assets\/\*\s*\n\s+Cache-Control: public, max-age=31536000, immutable/,
  );
  // The 404 document uses the exact same hashed asset URLs.
  const notFound = read('404.html');
  expect(notFound).toContain('<script src="' + preferenceSrc + '"></script>');
  expect(notFound).toContain('<script defer src="' + controlsSrc + '"></script>');
  expect(notFound).toContain('<script defer src="' + searchSrc + '"></script>');
});

test('heading anchors, dialog scroll containment and no-JS control hiding ship in site.css', () => {
  const css = readSiteCss();
  expect(css).toMatch(/\.docs-prose \.heading-anchor\{[^}]*min-width:1\.5rem/);
  expect(css).toMatch(/\.docs-prose \.heading-anchor:after\{content:"#";content:"#" \/ ""/);
  expect(css).toContain('.docs-prose .sample figcaption:before{content:"</>";content:"</>" / ""');
  expect(css).toContain(
    '.docs-prose .sample.terminal figcaption:before{content:"›_";content:"›_" / ""',
  );
  expect(css).toContain(
    '.oe-search-input:focus-visible{outline-offset:-2px;outline:2px solid #0000}',
  );
  expect(css).toContain('--input:#7d7d7d');
  expect(css).toMatch(/\.oe-search-dialog::backdrop\{[^}]*overflow:hidden/);
  expect(css).toMatch(/\.oe-search-dialog::backdrop\{[^}]*overscroll-behavior:contain/);
  expect(css).not.toMatch(/html:has\(dialog\.oe-search-dialog/);
  expect(css).toMatch(/html:not\(\[data-js\]\) \.oe-theme-controls/);
  const heroCss = readHeroCss();
  expect(heroCss).toContain('@media (scripting: none)');
  expect(heroCss).not.toContain(':host(:not(:defined))');
  expect(heroCss).toContain('display: none;');
  expect(heroCss).toContain("content: '$' / '';");
  expect(heroCss).toContain('@media (forced-colors: active)');
  expect(read('index.html')).toMatch(
    /<link rel="stylesheet" href="\/assets\/oe-hero-island\.[a-f0-9]+\.css">/,
  );
  expect(read('index.html')).not.toContain('href="/assets/oe-hero-island.css"');
  expect(css).toMatch(/@media \(scripting:\s*none\)/);
  expect(css).not.toContain('oe-quote-lane:not(:defined)');
  const litChunks = readdirSync(join(output, 'client', 'assets'))
    .filter((file) => /^(?:lit|oe-lit-quote)-.*\.js$/.test(file))
    .map((file) => read('client/assets/' + file))
    .join('\n');
  expect(litChunks).toMatch(
    /@media\s*\(scripting:\s*none\)\s*\{\s*\.lit-actions\s*\{\s*display:\s*none/,
  );
});
