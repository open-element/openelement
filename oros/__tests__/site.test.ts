import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { checkOutput } from '../src/output.js';
import { cleanPath } from '../src/paths.ts';
import { siteLocale } from '../src/renderer/locale.js';
import { buildOros } from '../scripts/build.js';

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

test('a site theme is compiled and linked only when declared', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-theme-'));
  try {
    const docs = join(root, 'docs');
    const output = join(root, 'dist');
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, 'index.md'), '# Theme probe\n\nStyled body.\n');
    const { buildSite } = await import('../dist/generator.js');
    await buildSite({
      input: [join(docs, '*.md')],
      output,
      theme: join(import.meta.dirname, 'fixtures/site-theme.css'),
    });
    const html = await readFile(join(output, 'index.html'), 'utf8');
    const css = await readFile(join(output, 'oros-theme.css'), 'utf8');
    expect(html).toContain('<link rel="stylesheet" href="/oros-theme.css">');
    expect(html).not.toContain('rel="stylesheet" href="/oros.css"');
    expect(css).toContain('.oros-fixture-theme');
    expect(css).toContain('underline');
    expect(existsSync(join(output, 'oros.css'))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
