import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const output = fileURLToPath(new URL('../../dist-public/', import.meta.url));
const read = (path: string) => readFileSync(join(output, path), 'utf8');

test('the production ledger describes the published bilingual site', () => {
  const ledger = JSON.parse(read('oe-ledger.json'));
  expect(ledger.pages.length).toBeGreaterThanOrEqual(70);
  for (const page of ledger.pages)
    expect(existsSync(join(output, page.path, 'index.html')), page.path).toBe(true);
  expect(ledger.homepage.javascriptBytes).toBeGreaterThan(0);
  expect(read('index.html')).toContain(String(ledger.homepage.gzipBytes));
  expect(read('zh/index.html')).toContain('lang="zh"');
});

test('public reference and search artifacts are generated', () => {
  const index = JSON.parse(read('reference-index.json'));
  expect(index.errorCodes).toContain('OE-ROUTE-006');
  expect(
    index.entries.some((entry: { entry: string }) => entry.entry === '@openelement/element'),
  ).toBe(true);
  for (const file of ['pagefind/pagefind.js', 'sitemap.xml', 'llms.txt', 'assets/inter.woff2']) {
    expect(existsSync(join(output, file)), file).toBe(true);
  }
  expect(read('reference/errors/index.html')).toContain('OE-ROUTE-006');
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
