import { expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { checkShims, checkShimsMarkdown } from './check-shims.ts';
const root = fileURLToPath(new URL('../..', import.meta.url));
const file = 'tools/repo/check-shims.ts';
const tracked = new Set([file]);
const header =
  '| # | 职责与原因 | 位置 | 所有者 | 退役条件 | 处置 |\n| --- | --- | --- | --- | --- | --- |';
const row = '| 42 | bridge | `' + file + '` | Router | 目标环境支持 | 保留为平台边缘 |';
const inventory = header + '\n' + row;

test('the live registry resolves against Git', () => {
  const report = checkShims(root);
  expect(report.violations).toEqual([]);
  expect(report.rowCount).toBeGreaterThan(0);
});

test.each([
  [header, 'vacuous'],
  [inventory.replace('位置', '源'), 'invalid-header'],
  [inventory.replace('---', '--'), 'invalid-header'],
  [inventory + '\n' + row, 'duplicate-number'],
  [inventory.replace('42', 'A'), 'malformed-row'],
  [inventory.replace('Router', ' '), 'empty-cell: 所有者'],
  [inventory.replace('目标环境支持', ''), 'empty-cell: 退役条件'],
  [inventory.replace('保留为平台边缘', '已删'), 'unknown-disposition'],
  [inventory.replace(file, 'missing/file.ts'), 'location-missing'],
  [inventory.replace(file, file + '`、`missing/file.ts'), 'location-missing'],
  [inventory.replace(file, file + '`、missing/file.ts`'), 'invalid-location'],
  [inventory.replace(file, file + ':9-2'), 'citation-out-of-range'],
  [inventory.replace(file, file + ':99999'), 'citation-out-of-range'],
  [inventory.replace(file, file + ':0'), 'citation-out-of-range'],
  [inventory.replace('bridge', '`' + file + ':99999`'), 'citation-out-of-range'],
  [inventory.replace(file, 'tools/repo/:1'), 'citation-out-of-range'],
])('rejects invalid inventories %#', (text, error) => {
  expect(checkShimsMarkdown(text, root, tracked).violations.join('\n')).toContain(error);
});

test('accepts all dispositions and tracked directories with valid citations', () => {
  for (const action of ['现在删', '条件到即删', '保留为平台边缘']) {
    const text = inventory
      .replace('保留为平台边缘', action)
      .replace(file, file + ':1-2`、`tools/repo/');
    expect(checkShimsMarkdown(text, root, tracked)).toEqual({
      rowCount: 1,
      citationCount: 1,
      violations: [],
    });
  }
});

test('working tree files without a tracked entry cannot prove ownership', () => {
  expect(checkShimsMarkdown(inventory, root, new Set()).violations.join()).toContain(
    'location-not-tracked',
  );
});

test('removed paths cannot return to the index', () => {
  const files = new Set([file, 'packages/router/src/lit.ts']);
  expect(checkShimsMarkdown(inventory, root, files).violations.join()).toContain(
    'deleted-location-present',
  );
});

test('unavailable Git and missing inventories fail closed', () => {
  const missing = root + '/does-not-exist';
  expect(checkShimsMarkdown(inventory, missing).violations.join()).toContain(
    'tracking-unavailable',
  );
  expect(checkShims(missing).violations.join()).toContain('inventory-missing');
});
