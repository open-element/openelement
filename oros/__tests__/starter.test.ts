import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { starter } from '../src/starter.js';

test('the Oros starter reads real Markdown/config templates and generates no CSS', () => {
  const files = starter('My Docs');
  expect(Object.keys(files).sort()).toEqual([
    'docs/api.md',
    'docs/guide.md',
    'docs/index.md',
    'docs/zh/api.md',
    'docs/zh/guide.md',
    'docs/zh/index.md',
    'oros.config.mjs',
  ]);
  expect(files['oros.config.mjs']).toBe(
    "export default { title: 'My Docs', base: '/', search: true };\n",
  );
  expect(files['oros.config.mjs']).not.toContain('theme:');
  expect(files['docs/index.md']).toContain('lang: en');
  expect(files['docs/index.md']).toContain('translationKey: index');
  expect(files['docs/index.md']).toContain('# Welcome to My Docs');
  expect(files['docs/zh/index.md']).toContain('lang: zh');
  expect(files['docs/zh/index.md']).toContain('# 欢迎使用 My Docs');
  expect(files['docs/api.md']).toContain('# API');
  expect(files['docs/zh/api.md']).toContain('# API 参考');
  expect(Object.keys(files).some((path) => path.endsWith('.css'))).toBe(false);
});

test('the starter loader reads template files instead of embedding CSS or Markdown', async () => {
  const source = await readFile(join(import.meta.dirname, '../src/starter.js'), 'utf8');
  expect(source).toContain('./starter-templates/');
  expect(source).not.toMatch(/@import|@layer|--oro-|\.oros-|# Welcome|theme\.css/);
});
