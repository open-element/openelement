import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { checkOutput } from '../src/output.js';
import { cleanPath } from '../src/paths.ts';
import { siteLocale } from '../src/renderer/locale.js';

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
