import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { beforeAll, expect, test } from 'vitest';
import { buildOros } from '../scripts/build.js';
import { inlineScriptTags } from './html-script-tags.ts';

const orosRoot = join(import.meta.dirname, '..');
const siteRoot = join(orosRoot, '..', 'oros-site');

beforeAll(async () => {
  if (!existsSync(join(orosRoot, 'dist', 'generator.js'))) await buildOros(orosRoot);
}, 60_000);

async function buildSiteToTemp() {
  const output = await mkdtemp(join(tmpdir(), 'oros-site-'));
  const previous = process.cwd();
  let config;
  process.chdir(siteRoot);
  try {
    config = (await import('../../oros-site/oros.config.js')).default;
    const { buildSite } = await import('../dist/generator.js');
    await buildSite({ ...config, output });
  } finally {
    process.chdir(previous);
  }
  return { config, output };
}

test('buildArticles highlights fenced code by default and honors a custom highlighter', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-build-articles-'));
  try {
    const file = join(root, 'post.md');
    await writeFile(
      file,
      '# Post\n\n```html\n<button disabled>Go</button>\n```\n\n```text\nplain <tag>\n```\n',
    );
    const { buildArticles } = await import('../dist/generator.js');
    const [article] = await buildArticles([file]);
    expect(article.html).toContain('<figure class="sample"><figcaption');
    expect(article.html).toContain('>HTML</figcaption>');
    expect(article.html).toContain('<pre class="shiki css-variables"');
    expect(article.html).toMatch(/class="hc-[a-z]+"/);
    expect(article.html).toContain('>Text</figcaption>');

    const [custom] = await buildArticles([file], {
      highlight: (_code, _language, escaped) => 'CUSTOM' + escaped,
    });
    expect(custom.html).toContain('CUSTOM');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('oros-site builds a Basecoat Nova docs shell on the Oros 0.2.2 theme pipeline', async () => {
  const theme = await readFile(join(siteRoot, 'theme.css'), 'utf8');
  expect(theme).toContain('@import "@openelement/oros/theme.css";');
  expect(theme).toContain('@import "./site.css";');
  expect(theme).not.toContain('@reference');
  const orosTheme = await readFile(join(orosRoot, 'src/theme/theme.css'), 'utf8');
  expect(orosTheme).toMatch(/^@import "tailwindcss";/);
  expect(orosTheme).toContain('@import "basecoat-css/base/base.css";');
  expect(orosTheme).toContain('@import "basecoat-css/components/button.css";');
  expect(orosTheme).toContain('@import "basecoat-css/components/card.css";');
  expect(orosTheme).toContain('@import "basecoat-css/components/kbd.css";');
  expect(orosTheme).toContain('@import "basecoat-css/components/alert.css";');
  expect(orosTheme).toContain('@import "basecoat-css/components/table.css";');
  expect(orosTheme).toContain('@import "./nova.css";');
  expect(orosTheme).not.toContain('basecoat-css/nova');
  expect(orosTheme).toContain('@import "./tokens.css";');
  expect(orosTheme).toContain('@import "./shell.css";');
  expect(orosTheme).toContain('@import "./prose.css";');
  expect(orosTheme).toContain('@import "./highlight.css";');
  expect(orosTheme).not.toContain('basecoat-css/sera');
  const site = await readFile(join(siteRoot, 'site.css'), 'utf8');
  expect(site).toContain('.oe-brand-mark');
  expect(site).not.toContain('--primary:');
  expect(site.split('\n').length).toBeLessThan(400);
  expect(existsSync(join(siteRoot, 'docs-prose.css'))).toBe(false);
  expect(existsSync(join(siteRoot, 'oe-tokens.css'))).toBe(false);
  expect(existsSync(join(siteRoot, 'highlight.css'))).toBe(false);

  const manifest = JSON.parse(await readFile(join(siteRoot, 'package.json'), 'utf8'));
  const deps = Object.keys(manifest.devDependencies);
  expect(deps).toContain('@openelement/oros');
  expect(deps).not.toContain('@openelement/compiler');
  expect(deps).toContain('basecoat-css');
  expect(manifest.devDependencies['@openelement/oros']).toBe('workspace:*');

  const configSource = await readFile(join(siteRoot, 'oros.config.js'), 'utf8');
  expect(configSource).not.toContain('@openelement/compiler');
  expect(configSource).not.toContain('runnerImport');

  const docs = await readdir(join(siteRoot, 'docs'));
  expect(docs).toContain('index.md');
  for (const file of ['start.md', 'deploy.md', 'index.md']) {
    const en = await readFile(join(siteRoot, 'docs', file), 'utf8');
    expect(en).not.toContain('24.2');
    expect(en).toContain('22.18');
    expect(en).not.toContain('22.12');
  }

  const { config, output } = await buildSiteToTemp();
  try {
    expect(config.theme).toBe('theme.css');
    const files = await readdir(output, { recursive: true });
    const index = await readFile(join(output, 'index.html'), 'utf8');
    const zhIndex = await readFile(join(output, 'zh/index.html'), 'utf8');
    const start = await readFile(join(output, 'start.html'), 'utf8');
    const reference = await readFile(join(output, 'reference.html'), 'utf8');
    const notFound = await readFile(join(output, '404.html'), 'utf8');
    const headers = await readFile(join(output, '_headers'), 'utf8');
    const sitemap = await readFile(join(output, 'sitemap.xml'), 'utf8');
    const css = await readFile(join(output, 'oros-theme.css'), 'utf8');
    const early = await readFile(join(output, 'oros-early.js'), 'utf8');
    const preference = await readFile(join(output, 'preference.js'), 'utf8');
    const siteUi = await readFile(join(output, 'site-ui.js'), 'utf8');

    // The default Oros theme plus site overrides compile into oros-theme.css.
    expect(files).toContain('oros-theme.css');
    expect(files).toContain('oros-early.js');
    expect(files).toContain('site-ui.js');
    expect(files).not.toContain('oros.css');
    expect(index).toContain('href="/oros-theme.css"');
    expect(start).toContain('href="/oros-theme.css"');
    expect(index).not.toContain('/oros.css');
    expect(css).toContain('--primary:light-dark(#404fe2,#a8b2ff)');
    expect(css).toContain('.oros-pages');
    expect(css).toContain('.oros-home');
    expect(css).toContain('.sample');
    expect(css).toContain('.btn');
    expect(css).toContain('.card');
    expect(css).toContain('.kbd');
    expect(css).toContain('.table');
    expect(css).toContain('.alert');
    expect(css).not.toContain('.calendar');
    expect(css).not.toContain('.carousel');
    expect(css).not.toContain('.sidebar');
    expect(css).not.toContain('.toast');
    expect(css).not.toContain('.drawer');
    expect(css).not.toContain('@reference');
    // A single scroll-offset mechanism (target scroll-margin, no root
    // scroll-padding), no theme-level dialog scroll lock, a mobile first-paint
    // nav hide gated by the same-origin head helper's `.oros-js` root class,
    // and the unlayered mobile anchor offset.
    expect(css).not.toContain('scroll-padding-top');
    expect(css).not.toContain('dialog[open]');
    expect(css).toContain('scroll-margin-top:var(--anchor-offset)');
    expect(css).toContain('--anchor-offset:8rem');
    expect(css).not.toContain('scripting:enabled');
    expect(css).not.toContain(':root[data-theme] .oros-pages:not(.enhanced)>nav');
    expect(css).toContain('.oros-js .oros-pages:not(.enhanced)>nav');
    // The enhanced outline's mobile sticky rule is unlayered so it wins over
    // the generated `max-[70rem]:static` utility (`@layer utilities`). Without
    // JS the element never gets `.enhanced` and stays static.
    const outlineRule = /\.oros-outline\.enhanced\{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(outlineRule).toContain('position:sticky');
    expect(outlineRule).toContain('inset-block-start:var(--header-height)');
    expect(outlineRule).toContain('z-index:10');
    expect(outlineRule).toContain('max-height:calc(100dvh - 5rem)');
    expect(outlineRule).toContain('background-color:var(--background)');
    expect(css).toContain('.max-\\[70rem\\]\\:static{position:static}');
    // Basecoat Nova (compiled by Tailwind via @apply) + the shared Oros theme.
    expect(Buffer.byteLength(css)).toBeLessThan(420_000);
    expect(css).toContain('--primary:light-dark(#404fe2,#a8b2ff)');

    // Basecoat components + Tailwind utilities decorate generated markup.
    expect(index).toMatch(/<a class="btn [^"]*" href="\.\/start\.html">Get started/);
    expect(index).toMatch(/<li class="card group [^"]*">/);
    expect(index).toContain('<link rel="icon" href="/mark.svg">');
    expect(start).toContain('<nav aria-label="Documentation" class="mt-1 gap-1');
    expect(start).not.toContain('mt-1 grid gap-1');
    expect(reference).toContain('<div class="table-container"');
    expect(reference).toContain('<table class="table">');

    // First-paint theme/SEO/headers/error document.
    expect(index).toContain('<meta name="color-scheme" content="light dark">');
    expect(index).toContain('<meta property="og:site_name" content="Oros by openElement">');
    expect(index).toContain(
      '<meta property="og:image" content="https://oros.openelement.org/og-default.png">',
    );
    expect(index).toContain(
      '<meta name="twitter:image" content="https://oros.openelement.org/og-default.png">',
    );
    expect(index).toContain('<meta name="twitter:title" content="The Oros manual">');
    expect(index).toContain(
      '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="/inter.woff2">',
    );
    expect(index).toContain(
      '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="/jetbrains-mono.woff2">',
    );
    expect(files).toContain('404.html');
    expect(files).toContain('_headers');
    expect(files).toContain('og-default.png');
    expect(files).not.toContain('404.md');
    expect(notFound).toContain('noindex');
    expect(notFound).toContain('Page not found');
    expect(notFound).toContain('href="/oros-theme.css"');
    expect(notFound).toContain('aria-label="Search docs ⌘ K"');
    expect(notFound).toContain('aria-label="Search docs ⌘ K" aria-expanded="false"');
    expect(notFound).toContain('<template id="search-help">');
    expect(notFound).toContain('role="alert" data-search-alert');
    expect(index).toContain('role="alert" data-search-alert');
    expect(notFound).toMatch(/class="card oros-notfound-card"/);
    expect(notFound).not.toContain('canonical');
    expect(sitemap).not.toContain('404');
    expect((sitemap.match(/<loc>/g) || []).length).toBe(16);
    expect(headers).toContain('Content-Security-Policy:');
    expect(headers).toMatch(/script-src 'self' 'wasm-unsafe-eval'/);
    expect(headers).not.toMatch(/script-src[^;\n]*unsafe-inline/);
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toContain('X-Frame-Options: DENY');
    expect(headers).toContain('Referrer-Policy: strict-origin-when-cross-origin');
    expect(headers).toContain('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    expect(headers).toContain('Strict-Transport-Security: max-age=31536000; includeSubDomains');
    expect(headers).toContain('Cache-Control: public, max-age=0, must-revalidate');
    expect(headers).toContain('/pagefind/*');

    // Theme bootstrap and the early root class are synchronous same-origin
    // classic scripts in <head> so the stored preference and collapsed mobile
    // chapters paint on the first frame; Pagefind's component UI is deferred
    // (the index and search markup still ship) and loaded on intent. No inline
    // script is emitted anywhere, so the strict script-src 'self' CSP holds.
    expect(index).toMatch(
      /<head>[\s\S]*<script src="\/oros-early\.js"><\/script>[\s\S]*<script src="\/preference\.js"><\/script>[\s\S]*<\/head>/,
    );
    expect(index).not.toMatch(/<body>[\s\S]*<script src="\/oros-early\.js">/);
    expect(index).not.toMatch(/<body>[\s\S]*<script src="\/preference\.js">/);
    expect(inlineScriptTags(index)).toEqual([]);
    expect(inlineScriptTags(notFound)).toEqual([]);
    // The first-frame theme sync stays in a tiny synchronous head script while
    // interactions and search live in the deferred end-of-body script. Every
    // generated page and the static 404 document carry both.
    expect(Buffer.byteLength(preference)).toBeLessThan(1024);
    const htmlPages = await Promise.all(
      files
        .filter((name: string) => name.endsWith('.html'))
        .map(async (name: string) => ({
          name,
          html: await readFile(join(output, name), 'utf8'),
        })),
    );
    expect(htmlPages.length).toBeGreaterThan(1);
    for (const { name, html } of htmlPages) {
      const head = html.slice(0, html.indexOf('</head>'));
      const body = html.slice(html.indexOf('<body>'), html.indexOf('</body>'));
      expect(head, name).toContain('<script src="/preference.js"></script>');
      expect(head, name).not.toContain('site-ui.js');
      expect(body, name).toContain('<script defer src="/site-ui.js"></script>');
      expect(body, name).not.toContain('/preference.js');
    }
    expect(preference).not.toContain('DOMContentLoaded');
    expect(preference).not.toContain('addEventListener');
    expect(preference).not.toContain('search');
    expect(early).toContain("classList.add('oros-js')");
    expect(early).toContain("classList.remove('oros-js')");
    expect(early).toContain('.oros-pages.enhanced');
    expect(early).toContain('4000');
    expect(Buffer.byteLength(early)).toBeLessThan(400);
    // The theme toggle has a constant accessible name; aria-pressed carries
    // the current dark state instead of an action label that contradicts it.
    expect(index).toContain(
      'data-theme-toggle aria-label="Dark mode" aria-pressed="false" title="Dark mode"',
    );
    expect(zhIndex).toContain(
      'data-theme-toggle aria-label="深色模式" aria-pressed="false" title="深色模式"',
    );
    expect(notFound).toContain(
      'data-theme-toggle aria-label="Dark mode" aria-pressed="false" title="Dark mode"',
    );
    for (const page of [index, zhIndex, start, notFound]) {
      expect(page).not.toContain('Switch to light mode');
      expect(page).not.toContain('Switch to dark mode');
      expect(page).not.toContain('Switch theme');
      expect(page).not.toContain('切换到浅色模式');
      expect(page).not.toContain('切换到深色模式');
      expect(page).not.toContain('切换主题');
    }
    expect(index).not.toContain('pagefind/pagefind-component-ui.js');
    expect(index).not.toContain('pagefind/pagefind-component-ui.css');
    expect(index).toContain('<pagefind-modal-trigger');
    expect(index).toContain('<pagefind-modal');
    expect(index).toContain('data-search-lazy aria-haspopup="dialog" aria-label="Search docs ⌘ K"');
    expect(files).toContain('pagefind/pagefind-entry.json');
    expect(files).toContain('pagefind/pagefind-component-ui.js');
    expect(files).toContain('pagefind/pagefind-component-ui.css');
    expect(siteUi).toContain("import('/pagefind/pagefind-component-ui.js')");
    expect(siteUi).toContain("link.dataset.pagefindUi = ''");
    expect(siteUi).toContain("classList.add('enhanced')");
    expect(siteUi).toContain('data-search-mod');
    expect(siteUi).not.toContain('min-width: 801px');
    expect(siteUi).toContain("label + ' ' + (mac ? '⌘ K' : 'Ctrl K')");
    expect(preference).not.toContain('/pagefind/');
    expect(preference).not.toContain('searchEnhanced');
    expect(preference).not.toContain('data-search');

    // Oros docs are static: no Lit, no DSD, no Basecoat JavaScript.
    expect(index).not.toContain('shadowrootmode');
    expect(start).not.toContain('shadowrootmode');
    const jsFiles = files.filter((name: string) => name.endsWith('.js'));
    const js = await Promise.all(
      jsFiles.map((name: string) => readFile(join(output, name), 'utf8')),
    );
    const allJs = js.join('\n');
    expect(files.some((name: string) => /basecoat/i.test(name))).toBe(false);
    expect(allJs).not.toMatch(
      /basecoat-css|basecoat(?:\.min)?\.js|from ['"]basecoat|import\(['"]basecoat/i,
    );
    expect(allJs).not.toMatch(/lit-html|@lit\/|lit-element|reactive-element|LitElement/);
    expect(index).not.toMatch(/<script[^>]+basecoat/i);
    expect(start).not.toMatch(/<script[^>]+basecoat/i);
    expect(index).not.toMatch(/<script[^>]+lit/i);
    expect(start).not.toMatch(/<script[^>]+lit/i);

    // The first-frame script and the deferred interaction script keep
    // Basecoat's dark class and tokens in sync.
    for (const script of [preference, siteUi]) {
      expect(script).toContain("root.classList.toggle('dark', dark)");
      expect(script).toContain('root.dataset.theme = dark ?');
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 120_000);

test('theme customization docs keep dark-mode contrast', async () => {
  for (const file of ['customize.md', 'zh/customize.md']) {
    const doc = await readFile(join(siteRoot, 'docs', file), 'utf8');
    expect(doc).toContain('--primary: light-dark(#404fe2, #a8b2ff);');
    expect(doc).not.toMatch(/--primary: #404fe2\b/);
  }
});

test('oros-site layout sources keep the 600-799px gutter and first-paint rules aligned', async () => {
  const decorate = await readFile(join(siteRoot, 'decorate.js'), 'utf8');
  const prose = await readFile(join(orosRoot, 'src/theme/prose.css'), 'utf8');
  const shell = await readFile(join(orosRoot, 'src/theme/shell.css'), 'utf8');
  const site = await readFile(join(siteRoot, 'site.css'), 'utf8');
  const nav = /const NAV = '([^']+)';/.exec(decorate)?.[1] ?? '';
  const docMain = /const DOC_MAIN =\s*'([^']+)';/.exec(decorate)?.[1] ?? '';

  // The full-bleed h1's negative margin uses --gutter, so the article column
  // must use the same token at 600-799px; a fixed 16px padding overflows by up
  // to 7px per side before the 50rem breakpoint.
  expect(docMain).toContain('px-[var(--gutter)]');
  expect(docMain).not.toContain('max-[50rem]:px-4');
  expect(prose).toContain('mx-[calc(var(--gutter)*-1)]');

  // The Tailwind `grid` utility used to override the first-paint nav hide
  // rule in @layer components; the default theme already gives navs grid.
  expect(nav).toContain('mt-1 gap-1');
  expect(nav).not.toContain('grid');
  // First-paint nav collapse is gated by the external oros-early.js root class
  // instead of `scripting`, so blocked/failed scripts leave the native list
  // visible. The theme owns the rule; site.css no longer duplicates it.
  expect(shell).toContain('@media (max-width: 50rem)');
  expect(shell).toContain('.oros-js .oros-pages:not(.enhanced) > nav');
  expect(shell).not.toContain('scripting: enabled');
  expect(site).not.toContain(':root[data-theme] .oros-pages:not(.enhanced) > nav');
  expect(site).toContain('.oe-theme-control');

  // One scroll-offset mechanism only; the mobile --anchor-offset override must
  // live in the unlayered default Oros theme so every site gets it.
  expect(shell).not.toContain('scroll-padding-top');
  expect(shell).not.toContain(':root:has(dialog[open])');
  expect(prose).toContain('scroll-mt-[var(--anchor-offset)]');
  const tokens = await readFile(join(orosRoot, 'src/theme/tokens.css'), 'utf8');
  expect(tokens).toMatch(
    /@media \(max-width: 70rem\) \{\s*:root:has\(\.oros-outline\) \{\s*--anchor-offset: 8rem;/,
  );
  expect(site).not.toContain('--anchor-offset');

  // The enhanced mobile outline stays sticky via an unlayered site rule that
  // beats decorate.js's `max-[70rem]:static` utility; the utility stays for
  // no-JS/non-enhanced static behavior, and the sticky rule must precede the
  // layered block so it is not emitted inside @layer components.
  const outlineSticky =
    /@media \(max-width: 70rem\) \{\n {2}\.oros-outline\.enhanced \{\n {4}position: sticky;/.exec(
      site,
    );
  expect(outlineSticky).not.toBeNull();
  expect(site.indexOf(outlineSticky[0])).toBeLessThan(site.indexOf('@layer components {'));
  expect(decorate).toContain('max-[70rem]:static');
  expect(site).toContain('max-height: calc(100dvh - 5rem);');
  expect(site).toContain('background-color: var(--background);');

  // Theme toggle labels are static accessible names; site-ui.js and the
  // markup agree in both languages.
  const header = await readFile(join(siteRoot, 'header.js'), 'utf8');
  expect(header).toContain("theme: zh ? '深色模式' : 'Dark mode'");
  expect(header).not.toContain('切换主题');
});

type Handler = (event?: unknown) => void;

function runPreference({
  preference = null,
  systemDark = false,
  lang = 'en',
}: { preference?: string | null; systemDark?: boolean; lang?: string } = {}) {
  const classes = new Set<string>();
  const storage = new Map<string, string>();
  if (preference !== null) storage.set('open-theme', preference);
  const attrs = new Map<string, string>();
  const meta = { content: 'light dark' };
  const documentListeners: Record<string, Handler[]> = {};
  const windowListeners: Record<string, Handler[]> = {};
  const toggleListeners: Record<string, Handler[]> = {};
  const systemListeners: Handler[] = [];
  const on = (bucket: Record<string, Handler[]>) => (type: string, fn: Handler) => {
    (bucket[type] ??= []).push(fn);
  };
  const fire = (bucket: Record<string, Handler[]>, type: string, event: unknown = {}) => {
    for (const fn of bucket[type] ?? []) fn(event);
  };
  const root = {
    dataset: {} as Record<string, string>,
    lang,
    classList: {
      toggle(name: string, force: boolean) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
      has(name: string) {
        return classes.has(name);
      },
    },
  };
  const toggle = {
    hidden: true,
    title: '',
    attributes: attrs,
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
    addEventListener: on(toggleListeners),
  };
  const system = {
    matches: systemDark,
    addEventListener(_type: string, fn: Handler) {
      systemListeners.push(fn);
    },
  };
  const matchMedia = (query: string) =>
    query.includes('prefers-color-scheme')
      ? system
      : { matches: !query.includes('max-width'), addEventListener() {} };
  const document = {
    documentElement: root,
    readyState: 'loading' as 'loading' | 'interactive' | 'complete',
    body: {},
    querySelector(selector: string) {
      if (selector === '[data-theme-toggle]') return toggle;
      if (selector === 'meta[name="color-scheme"]') return meta;
      return null;
    },
    querySelectorAll() {
      return [] as unknown[];
    },
    addEventListener: on(documentListeners),
  };
  const localStorage = {
    getItem(key: string) {
      return storage.has(key) ? (storage.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      storage.set(key, value);
    },
    removeItem(key: string) {
      storage.delete(key);
    },
  };
  const window = { addEventListener: on(windowListeners) };
  const navigator = { platform: 'MacIntel' };
  const customElements = { get: () => undefined };
  const sessionStorage = {
    getItem() {
      return null;
    },
    setItem() {},
    removeItem() {},
  };
  return {
    root,
    toggle,
    document,
    matchMedia,
    localStorage,
    window,
    navigator,
    customElements,
    sessionStorage,
    storage,
    snapshot() {
      return {
        theme: root.dataset.theme,
        dark: classes.has('dark'),
        stored: localStorage.getItem('open-theme'),
        label: attrs.get('aria-label'),
        title: toggle.title,
        pressed: attrs.get('aria-pressed'),
        colorScheme: meta.content,
      };
    },
    ready() {
      document.readyState = 'interactive';
      fire(documentListeners, 'DOMContentLoaded');
    },
    listenerCount() {
      const count = (bucket: Record<string, Handler[]>) =>
        Object.values(bucket).reduce((total, list) => total + list.length, 0);
      return (
        count(documentListeners) +
        count(windowListeners) +
        count(toggleListeners) +
        systemListeners.length
      );
    },
    click() {
      fire(toggleListeners, 'click');
    },
    changeSystem(dark: boolean) {
      system.matches = dark;
      for (const fn of systemListeners) fn({ matches: dark });
    },
    storageEvent(key: string | null, value?: string | null) {
      if (value === null || value === undefined) storage.delete('open-theme');
      else storage.set('open-theme', value);
      fire(windowListeners, 'storage', { key, newValue: value ?? null });
    },
  };
}

test('preference.js performs only the synchronous first-frame theme sync', async () => {
  const source = await readFile(join(siteRoot, 'public/preference.js'), 'utf8');
  expect(Buffer.byteLength(source)).toBeLessThan(1024);
  for (const forbidden of [
    'DOMContentLoaded',
    'addEventListener',
    'MutationObserver',
    'search',
    'theme-toggle',
  ]) {
    expect(source, forbidden).not.toContain(forbidden);
  }

  const scope = runPreference({ systemDark: true });
  new Script(source, { filename: 'preference.js' }).runInNewContext(scope);
  // The theme is correct immediately after the head script, before any
  // DOMContentLoaded or deferred interaction script runs. The toggle label
  // and ARIA state are not touched here.
  expect(scope.snapshot()).toMatchObject({
    theme: 'dark',
    dark: true,
    stored: null,
    colorScheme: 'light dark',
  });
  expect(scope.snapshot().label).toBeUndefined();
  expect(scope.listenerCount()).toBe(0);
  scope.ready();
  expect(scope.listenerCount()).toBe(0);

  const explicitLight = runPreference({ systemDark: true, preference: 'light' });
  new Script(source, { filename: 'preference.js' }).runInNewContext(explicitLight);
  expect(explicitLight.snapshot()).toMatchObject({
    theme: 'light',
    dark: false,
    stored: 'light',
    colorScheme: 'light',
  });
});

test('preference.js and site-ui.js mirror the theme choice and return to the system preference', async () => {
  const [preferenceSource, siteUiSource] = await Promise.all([
    readFile(join(siteRoot, 'public/preference.js'), 'utf8'),
    readFile(join(siteRoot, 'public/site-ui.js'), 'utf8'),
  ]);
  const run = (options: Parameters<typeof runPreference>[0]) => {
    const scope = runPreference(options);
    new Script(preferenceSource, { filename: 'preference.js' }).runInNewContext(scope);
    new Script(siteUiSource, { filename: 'site-ui.js' }).runInNewContext(scope);
    scope.ready();
    return scope;
  };

  const systemDark = run({ systemDark: true });
  for (const source of [preferenceSource, siteUiSource]) {
    expect(source).not.toContain('Switch to light mode');
    expect(source).not.toContain('Switch to dark mode');
    expect(source).not.toContain('切换到浅色模式');
    expect(source).not.toContain('切换到深色模式');
  }

  expect(systemDark.snapshot()).toMatchObject({
    theme: 'dark',
    dark: true,
    stored: null,
    label: 'Dark mode',
    title: 'Dark mode',
    pressed: 'true',
    colorScheme: 'light dark',
  });

  const explicitLight = run({ systemDark: true, preference: 'light', lang: 'zh' });
  expect(explicitLight.snapshot()).toMatchObject({
    theme: 'light',
    dark: false,
    stored: 'light',
    label: '深色模式',
    title: '深色模式',
    pressed: 'false',
    colorScheme: 'light',
  });

  // System light: first click pins dark; clicking back to the system value
  // removes the override instead of storing "light".
  const cycle = run({ systemDark: false });
  cycle.click();
  expect(cycle.snapshot()).toMatchObject({
    theme: 'dark',
    dark: true,
    stored: 'dark',
    pressed: 'true',
    colorScheme: 'dark',
  });
  expect(cycle.snapshot().label).toBe('Dark mode');
  expect(cycle.snapshot().title).toBe('Dark mode');
  cycle.click();
  expect(cycle.snapshot()).toMatchObject({
    theme: 'light',
    dark: false,
    stored: null,
    label: 'Dark mode',
    title: 'Dark mode',
    pressed: 'false',
    colorScheme: 'light dark',
  });

  // System dark: first click pins light; clicking back removes it.
  const darkCycle = run({ systemDark: true });
  darkCycle.click();
  expect(darkCycle.snapshot()).toMatchObject({
    theme: 'light',
    dark: false,
    stored: 'light',
    pressed: 'false',
  });
  darkCycle.click();
  expect(darkCycle.snapshot()).toMatchObject({
    theme: 'dark',
    dark: true,
    stored: null,
    pressed: 'true',
  });

  // A stored pin survives system changes (not removed retroactively).
  const pinned = run({ systemDark: false });
  pinned.click();
  pinned.changeSystem(true);
  expect(pinned.snapshot()).toMatchObject({ theme: 'dark', stored: 'dark', pressed: 'true' });
  pinned.changeSystem(false);
  expect(pinned.snapshot()).toMatchObject({
    theme: 'dark',
    stored: 'dark',
    label: 'Dark mode',
    title: 'Dark mode',
    pressed: 'true',
  });

  // With no override, system changes update scheme, label and pressed state.
  const following = run({ systemDark: false });
  following.changeSystem(true);
  expect(following.snapshot()).toMatchObject({
    theme: 'dark',
    dark: true,
    stored: null,
    label: 'Dark mode',
    title: 'Dark mode',
    pressed: 'true',
    colorScheme: 'light dark',
  });
  following.changeSystem(false);
  expect(following.snapshot()).toMatchObject({
    theme: 'light',
    dark: false,
    stored: null,
    label: 'Dark mode',
    title: 'Dark mode',
    pressed: 'false',
  });

  // Another tab's storage change is mirrored without reloading.
  following.storageEvent('open-theme', 'dark');
  expect(following.snapshot()).toMatchObject({
    theme: 'dark',
    dark: true,
    stored: 'dark',
    pressed: 'true',
  });
  following.storageEvent('open-theme', null);
  expect(following.snapshot()).toMatchObject({
    theme: 'light',
    dark: false,
    stored: null,
    pressed: 'false',
  });
});
