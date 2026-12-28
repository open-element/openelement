import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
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

test('oros-site builds a self-contained Oros 0.3.0 docs shell without the retired theme', async () => {
  const theme = await readFile(join(siteRoot, 'theme.css'), 'utf8');
  expect(theme).toMatch(/^@import "tailwindcss";/);
  expect(theme).toContain('@import "./docs-prose.css";');
  expect(theme).toContain('@import "./highlight.css";');
  expect(theme).toContain('@import "./oe-tokens.css";');
  expect(theme).not.toContain('@reference');
  expect(theme).not.toContain('@openelement/ui');
  // The restored Starlight-inspired shell is site-owned CSS: Basecoat Sera's
  // square editorial layer (~275 KB of components) must not ship again.
  expect(theme).not.toContain('basecoat-css');

  const manifest = JSON.parse(await readFile(join(siteRoot, 'package.json'), 'utf8'));
  const deps = Object.keys(manifest.devDependencies);
  expect(deps).toContain('@openelement/oros');
  expect(deps).not.toContain('@openelement/compiler');
  expect(deps).not.toContain('@openelement/ui');
  expect(deps).not.toContain('basecoat-css');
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
    const css = await readFile(join(output, 'oros-theme.css'), 'utf8');
    const preference = await readFile(join(output, 'preference.js'), 'utf8');

    // The compiled theme replaces the retired default stylesheet.
    expect(files).toContain('oros-theme.css');
    expect(files).not.toContain('oros.css');
    expect(index).toContain('href="/oros-theme.css"');
    expect(start).toContain('href="/oros-theme.css"');
    expect(index).not.toContain('/oros.css');
    expect(css).toContain('--primary:light-dark(#404fe2,#a8b2ff)');
    expect(css).toContain('.oros-pages');
    expect(css).toContain('.oros-home');
    expect(css).toContain('.sample');
    expect(css).not.toContain('@reference');
    // The old reading surface was ~33 KB of CSS; keep the Tailwind-compiled
    // theme in the same budget class instead of the 330 KB Sera bundle.
    expect(Buffer.byteLength(css)).toBeLessThan(120_000);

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
