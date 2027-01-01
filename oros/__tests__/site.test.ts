import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { checkOutput } from '../src/output.js';
import { cleanPath } from '../src/paths.ts';
import { siteLocale } from '../src/renderer/locale.js';
import { buildOros } from '../scripts/build.js';
import { inlineScriptTags } from './html-script-tags.ts';

const orosRoot = join(import.meta.dirname, '..');

beforeAll(async () => {
  if (!existsSync(join(orosRoot, 'dist', 'generator.js'))) {
    await buildOros(orosRoot);
  }
}, 60_000);

test.each([
  ['/index.html', '/'],
  ['/zh/index.html', '/zh/'],
  ['/docs/guide.html', '/docs/guide'],
  ['/docs/guide', '/docs/guide'],
  ['/docs/index.html/child', '/docs/index.html/child'],
])('canonical path and Router agree for %s', (path, expected) => {
  expect(cleanPath(path)).toBe(expected);
  expect(cleanPath(expected)).toBe(expected);
});

test('a translation override is scoped to one site and leaves other labels intact', async () => {
  const custom = await siteLocale({ zh: { copy: '复制此示例' } });
  const defaults = await siteLocale();
  expect(custom('zh').t('copy')).toBe('复制此示例');
  expect(defaults('zh').t('copy')).toBe('复制代码');
  expect(custom('zh').t('skip')).toBe(defaults('zh').t('skip'));
  expect(custom('ar').dir).toBe('rtl');
});

test('a rejected output does not poison the next concurrent generator', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-output-'));
  try {
    const conflict = checkOutput(root, ['Guide/index.html', 'guide/page.html']);
    const valid = checkOutput(root, ['guide/index.html', '中文/文档.html']);
    await expect(conflict).rejects.toThrow('conflicting output names');
    await valid;
    expect(await readdir(root)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Oros ships a default theme, a site theme overrides it, and theme:false opts out', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-theme-'));
  try {
    const docs = join(root, 'docs');
    const output = join(root, 'dist');
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, 'index.md'), '# Theme probe\n\nStyled body.\n');
    const { buildSite } = await import('../dist/generator.js');

    // No theme option: the built-in Basecoat theme is compiled and linked.
    await buildSite({ input: [join(docs, '*.md')], output });
    const defaultHtml = await readFile(join(output, 'index.html'), 'utf8');
    const defaultCss = await readFile(join(output, 'oros-theme.css'), 'utf8');
    expect(defaultHtml).toContain('<link rel="stylesheet" href="/oros-theme.css">');
    expect(defaultHtml).toContain('<meta name="color-scheme" content="light dark">');
    expect(defaultHtml).toContain('<link rel="icon" href="data:image/svg+xml,');
    // A tiny external same-origin classic head script marks the root before
    // first paint so mobile chapters start collapsed without inline script or
    // a scripting media query. The client or the helper's timeout restores the
    // native disclosure when scripts fail.
    expect(defaultHtml).toMatch(
      /<head>[\s\S]*<script src="\/oros-early\.js"><\/script>[\s\S]*<\/head>/,
    );
    expect(defaultHtml).not.toMatch(/<body>[\s\S]*<script src="\/oros-early\.js">/);
    expect(inlineScriptTags(defaultHtml)).toEqual([]);
    const early = await readFile(join(output, 'oros-early.js'), 'utf8');
    expect(early).toContain("classList.add('oros-js')");
    expect(early).toContain("classList.remove('oros-js')");
    expect(early).toContain('.oros-pages.enhanced');
    expect(early).toContain('4000');
    expect(defaultCss).toContain('.oros-layout');
    expect(defaultCss).toContain('.sample');
    expect(defaultCss).not.toContain('.oros-fixture-theme');
    expect(defaultCss).toContain(':root:has(.oros-outline){--anchor-offset:8rem}');
    expect(defaultCss).toContain('--input:light-dark(#7d859c,#777e94)');
    expect(defaultCss).toContain('.btn:focus-visible{outline:2px solid var(--accent-fg)');
    expect(defaultCss).toContain('content:"→";content:"→" / ""');
    expect(defaultCss).toContain('content:"←";content:"←" / ""');
    // One scroll offset only (target scroll-margin), no root scroll-padding
    // that would make focus on the sticky header jump; no theme-level root
    // scroll lock for dialogs (Pagefind owns modal scroll containment), and
    // the mobile chapter list hides from the first paint only while the
    // same-origin head helper has marked the root (`.oros-js`).
    expect(defaultCss).toContain('scroll-margin-top:var(--anchor-offset)');
    expect(defaultCss).not.toContain('scroll-padding-top');
    expect(defaultCss).not.toContain('dialog[open]');
    expect(defaultCss).not.toContain('scripting:enabled');
    expect(defaultCss).toContain('.oros-js .oros-pages:not(.enhanced)>nav');
    expect(existsSync(join(output, 'oros.css'))).toBe(false);

    // A site theme replaces the compiled entry.
    await buildSite({
      input: [join(docs, '*.md')],
      output,
      theme: join(import.meta.dirname, 'fixtures/site-theme.css'),
    });
    const customHtml = await readFile(join(output, 'index.html'), 'utf8');
    const customCss = await readFile(join(output, 'oros-theme.css'), 'utf8');
    expect(customHtml).toContain('<link rel="stylesheet" href="/oros-theme.css">');
    expect(customHtml).not.toContain('rel="stylesheet" href="/oros.css"');
    expect(customCss).toContain('.oros-fixture-theme');
    expect(customCss).not.toContain('.oros-layout');

    // theme:false keeps semantic HTML without a theme stylesheet, color-scheme
    // meta or the default-theme early helper.
    await buildSite({ input: [join(docs, '*.md')], output, theme: false });
    const bareHtml = await readFile(join(output, 'index.html'), 'utf8');
    expect(bareHtml).not.toContain('rel="stylesheet" href="/oros-theme.css"');
    expect(bareHtml).not.toContain('name="color-scheme"');
    expect(bareHtml).not.toContain('oros-early.js');
    expect(existsSync(join(output, 'oros-theme.css'))).toBe(false);
    expect(existsSync(join(output, 'oros-early.js'))).toBe(false);

    // An explicit stylesheet and colorScheme pair with theme:false.
    await buildSite({
      input: [join(docs, '*.md')],
      output,
      theme: false,
      stylesheet: '/site.css',
      colorScheme: 'dark',
    });
    const externalHtml = await readFile(join(output, 'index.html'), 'utf8');
    expect(externalHtml).toContain('<link rel="stylesheet" href="/site.css">');
    expect(externalHtml).not.toContain('rel="stylesheet" href="/oros-theme.css"');
    expect(externalHtml).toContain('<meta name="color-scheme" content="dark">');
    expect(externalHtml).not.toContain('oros-early.js');
    expect(existsSync(join(output, 'oros-theme.css'))).toBe(false);
    expect(existsSync(join(output, 'oros-early.js'))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Oros emits deferred script descriptors and validates script entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-scripts-'));
  try {
    const docs = join(root, 'docs');
    const assets = join(root, 'assets');
    const output = join(root, 'dist');
    await mkdir(docs, { recursive: true });
    await mkdir(assets, { recursive: true });
    await writeFile(join(docs, 'index.md'), '# Scripts\n');
    await writeFile(join(assets, 'sync.js'), 'window.__sync = true;\n');
    await writeFile(join(assets, 'late.js'), 'window.__late = true;\n');
    const { buildSite } = await import('../dist/generator.js');
    const baseOptions = { input: [join(docs, '*.md')], output, assets, theme: false };

    await buildSite({
      ...baseOptions,
      scripts: ['/sync.js', { src: '/late.js', defer: true }],
    });
    const html = await readFile(join(output, 'index.html'), 'utf8');
    expect(html).toMatch(
      /<script src="\/sync\.js"><\/script>\s*<script defer src="\/late\.js"><\/script>[\s\S]*<\/body>/,
    );
    expect(await readFile(join(output, 'late.js'), 'utf8')).toBe('window.__late = true;\n');

    const malformed = 'Oros: expected root-relative .js asset paths under base';
    await expect(
      buildSite({ ...baseOptions, scripts: [{ src: '/late.js', defer: 'yes' }] }),
    ).rejects.toThrow(malformed);
    await expect(
      buildSite({ ...baseOptions, scripts: [{ src: '/late.js', extra: true }] }),
    ).rejects.toThrow(malformed);
    await expect(buildSite({ ...baseOptions, scripts: [{ defer: true }] })).rejects.toThrow(
      malformed,
    );
    await expect(buildSite({ ...baseOptions, scripts: ['../late.js'] })).rejects.toThrow(malformed);
    await expect(
      buildSite({ ...baseOptions, scripts: [{ src: '/missing.js', defer: true }] }),
    ).rejects.toThrow('missing script assets');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('client navigation refreshes Open Graph and Twitter metadata', async () => {
  const source = await readFile(join(import.meta.dirname, '../src/client/index.ts'), 'utf8');
  expect(source).toContain('meta[property^="og:"]');
  expect(source).toContain('meta[name^="twitter:"]');
});

test('client syncs Pagefind trigger labels and guards backdrop scrolling', async () => {
  const source = await readFile(join(import.meta.dirname, '../src/client/index.ts'), 'utf8');
  const [preference, siteUi] = await Promise.all([
    readFile(join(import.meta.dirname, '../../oros-site/public/preference.js'), 'utf8'),
    readFile(join(import.meta.dirname, '../../oros-site/public/site-ui.js'), 'utf8'),
  ]);
  expect(source).toContain('syncSearchTriggerLabels');
  expect(source).toContain('customElements.whenDefined');
  expect(source).toContain('dialog.pf-modal');
  expect(source).toContain("dialog.addEventListener('wheel'");
  expect(source).toContain("dialog.addEventListener('touchmove'");
  expect(source).not.toContain("document.addEventListener('wheel'");
  expect(source).not.toContain("document.addEventListener('touchmove'");
  // The dialog-scoped guard has one owner (the Oros client); neither site
  // script may bind a duplicate document-wide listener. The head preference
  // script also stays tiny and synchronous-only.
  for (const script of [preference, siteUi]) {
    expect(script).not.toContain("addEventListener('wheel'");
    expect(script).not.toContain("addEventListener('touchmove'");
  }
  expect(Buffer.byteLength(preference)).toBeLessThan(1024);
  expect(preference).not.toContain('DOMContentLoaded');
  expect(preference).not.toContain('/pagefind/');
});

test('Oros code copy keeps its live status outside the button', async () => {
  const source = await readFile(join(import.meta.dirname, '../src/client/index.ts'), 'utf8');
  const prose = await readFile(join(import.meta.dirname, '../src/theme/prose.css'), 'utf8');
  expect(source).toContain("this.querySelector<HTMLElement>('[role=status]')");
  expect(source).toContain('this.append(feedback)');
  expect(source).not.toContain('button.append(status)');
  expect(source).not.toContain("button.querySelector<HTMLElement>('[role=status]')");
  expect(prose).toContain('oros-code-copy > [role="status"]');
  expect(prose).not.toContain('.oros-copy span:empty');
});

test('Markdown tables keep native table semantics in a focusable scroll wrapper', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-table-'));
  try {
    const file = join(root, 'table.md');
    await writeFile(
      file,
      '# Table\n\n| Name | Value |\n| --- | --- |\n| Alpha | 1 |\n| Beta | 2 |\n',
    );
    const { buildArticles } = await import('../dist/generator.js');
    const [article] = await buildArticles([file]);
    expect(article.html).toContain(
      '<div class="oros-table-wrap" tabindex="0" role="group" aria-label="Scrollable table">',
    );
    expect(article.html).toMatch(
      /<div class="oros-table-wrap"[^>]*><table aria-label="Data table 1">/,
    );
    expect(article.html).not.toContain('<table role="region"');
    expect(article.html).not.toContain('<table tabindex="0"');

    const prose = await readFile(join(import.meta.dirname, '../src/theme/prose.css'), 'utf8');
    expect(prose).toContain('display: table;');
    expect(prose).toContain('.oros-table-wrap');
    expect(prose).toContain('overflow-x-auto');
    expect(prose).not.toMatch(/main table \{\s*@apply my-5 block/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('default theme hides the Pagefind trigger only without scripting and keeps header space', async () => {
  const shell = await readFile(join(import.meta.dirname, '../src/theme/shell.css'), 'utf8');
  expect(shell).not.toContain('header pagefind-modal-trigger:not(:defined)');
  expect(shell).toMatch(/@media \(scripting: none\) \{\s*header pagefind-modal-trigger,/);
  expect(shell).toContain('pagefind-modal:not(:defined)');
});

test('client enhancements memoize labels, throttle scroll work and scope observers', async () => {
  const source = await readFile(join(import.meta.dirname, '../src/client/index.ts'), 'utf8');
  expect(source).toContain('new WeakMap<HTMLElement, LayoutLabels>()');
  expect(source).toContain('JSON.parse(source)');
  expect(source).toContain('requestAnimationFrame');
  expect(source).toContain('getBoundingClientRect().top + scrollY');
  expect(source).not.toContain('.observe(document.body');
  expect(source).toContain('body > header[data-header]');
  expect(source).toContain('modalObservers');
});

test('font preload and Pagefind pipelines share reads and batch independent work', async () => {
  const preload = await readFile(
    join(import.meta.dirname, '../src/application/preload-fonts.ts'),
    'utf8',
  );
  expect(preload).toContain('new Map<string, Promise<string>>()');
  expect(preload).toContain('stylesheetReads.get(path)');
  const search = await readFile(join(import.meta.dirname, '../src/search.js'), 'utf8');
  expect(search).toContain('const sources = [...paths]');
  expect(search).toContain('Promise.all(sources.map((sourcePath) => read(sourcePath)))');
  expect(search).toContain(
    'Promise.all([...files].map(([name, data]) => emit(output, name, data)))',
  );
});
