import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { beforeAll, expect, test } from 'vitest';
import { buildOros } from '../scripts/build.js';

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
  expect(theme).not.toContain('@openelement/ui');
  const orosTheme = await readFile(join(orosRoot, 'src/theme/theme.css'), 'utf8');
  expect(orosTheme).toMatch(/^@import "tailwindcss";/);
  expect(orosTheme).toContain('@import "basecoat-css/nova";');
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
  expect(deps).not.toContain('@openelement/ui');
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
    expect(en).toContain('22.12');
  }

  const { config, output } = await buildSiteToTemp();
  try {
    expect(config.theme).toBe('theme.css');
    const files = await readdir(output, { recursive: true });
    const index = await readFile(join(output, 'index.html'), 'utf8');
    const start = await readFile(join(output, 'start.html'), 'utf8');
    const reference = await readFile(join(output, 'reference.html'), 'utf8');
    const notFound = await readFile(join(output, '404.html'), 'utf8');
    const headers = await readFile(join(output, '_headers'), 'utf8');
    const sitemap = await readFile(join(output, 'sitemap.xml'), 'utf8');
    const css = await readFile(join(output, 'oros-theme.css'), 'utf8');
    const preference = await readFile(join(output, 'preference.js'), 'utf8');

    // The default Oros theme plus site overrides compile into oros-theme.css.
    expect(files).toContain('oros-theme.css');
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
    expect(css).not.toContain('@reference');
    // Basecoat Nova (compiled by Tailwind via @apply) + the shared Oros theme.
    expect(Buffer.byteLength(css)).toBeLessThan(420_000);
    expect(css).toContain('--primary:light-dark(#404fe2,#a8b2ff)');

    // Basecoat components + Tailwind utilities decorate generated markup.
    expect(index).toMatch(/<a class="btn [^"]*" href="\.\/start\.html">Get started/);
    expect(index).toMatch(/<li class="card group [^"]*">/);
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

    // Theme bootstrap is a synchronous same-origin script in <head> so a
    // stored preference paints on the first frame; Pagefind's component UI is
    // deferred (the index and search markup still ship) and loaded on intent.
    expect(index).toMatch(/<head>[\s\S]*<script src="\/preference\.js"><\/script>[\s\S]*<\/head>/);
    expect(index).not.toMatch(/<body>[\s\S]*<script src="\/preference\.js">/);
    expect(index).not.toContain('pagefind/pagefind-component-ui.js');
    expect(index).not.toContain('pagefind/pagefind-component-ui.css');
    expect(index).toContain('<pagefind-modal-trigger');
    expect(index).toContain('<pagefind-modal');
    expect(files).toContain('pagefind/pagefind-entry.json');
    expect(files).toContain('pagefind/pagefind-component-ui.js');
    expect(files).toContain('pagefind/pagefind-component-ui.css');
    expect(preference).toContain("import('/pagefind/pagefind-component-ui.js')");
    expect(preference).toContain("link.dataset.pagefindUi = ''");
    expect(preference).toContain("classList.add('enhanced')");
    expect(preference).toContain('data-search-mod');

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

    // The classic preference script keeps Basecoat's dark class and tokens in sync.
    expect(preference).toContain("root.classList.toggle('dark', dark)");
    expect(preference).toContain('root.dataset.theme = dark ?');
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 120_000);

function runPreference({ preference = null, systemDark = false, lang = 'en' } = {}) {
  const classes = new Set<string>();
  const root = {
    dataset: {},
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
  const toggle = { hidden: true, title: '', setAttribute() {} };
  const document = {
    documentElement: root,
    querySelector(selector: string) {
      return selector === '[data-theme-toggle]' ? toggle : null;
    },
    addEventListener() {},
  };
  const matchMedia = () => ({ matches: systemDark, addEventListener() {} });
  const localStorage = { getItem: () => preference, setItem() {} };
  return { root, toggle, document, matchMedia, localStorage };
}

test('preference.js mirrors the theme choice onto Basecoat html.dark', async () => {
  const source = await readFile(join(siteRoot, 'public/preference.js'), 'utf8');
  const run = (options: Parameters<typeof runPreference>[0]) => {
    const scope = runPreference(options);
    new Script(source, { filename: 'preference.js' }).runInNewContext(scope);
    return scope;
  };

  const systemDark = run({ systemDark: true });
  expect(systemDark.root.dataset.theme).toBe('dark');
  expect(systemDark.root.classList.has('dark')).toBe(true);
  expect(systemDark.toggle.hidden).toBe(false);
  expect(systemDark.toggle.title).toBe('Switch to light mode');

  const explicitLight = run({ systemDark: true, preference: 'light', lang: 'zh' });
  expect(explicitLight.root.dataset.theme).toBe('light');
  expect(explicitLight.root.classList.has('dark')).toBe(false);
  expect(explicitLight.toggle.title).toBe('切换到深色模式');

  const explicitDark = run({ systemDark: false, preference: 'dark' });
  expect(explicitDark.root.dataset.theme).toBe('dark');
  expect(explicitDark.root.classList.has('dark')).toBe(true);
  expect(explicitDark.toggle.title).toBe('Switch to light mode');
});
