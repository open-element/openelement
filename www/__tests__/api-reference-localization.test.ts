import { win32 } from 'node:path';
import { expect, test } from 'vitest';
import { renderApiReference } from '@openelement/oros/reference';
import { apiReference } from '../app/data/_generated-reference.ts';
import { englishExportOverrides } from '../app/data/api-reference-en.ts';
import { apiReferencePreview, apiReferenceSourceKey } from '../app/data/api-reference-previews.ts';
import { chineseExportSummaries } from '../app/data/api-reference-zh.ts';

type ExportRow = {
  name: string;
  anchor: string;
  source: { path: string; line: number };
  summary: string;
  options: readonly { name: string; type: string }[];
};

const exports = apiReference.packages.flatMap<ExportRow>((pkg) =>
  pkg.subpaths.flatMap<ExportRow>((subpath) => subpath.exports),
);

test('internal import targets are marked in the inventory and excluded from author declarations', () => {
  const compiler = apiReference.packages.find((pkg) => pkg.id === 'compiler');
  const element = apiReference.packages.find((pkg) => pkg.id === 'element');
  expect(compiler?.internalSubpaths).toEqual([
    './internal/package-identity',
    './internal/postcss',
    './internal/typescript',
  ]);
  expect(compiler?.supportedSubpaths).toEqual(['.', './package', './vite']);
  expect(element?.internalSubpaths).toContain('./internal/compiled/leaf-runtime');
  for (const pkg of apiReference.packages) {
    for (const internal of pkg.internalSubpaths) {
      expect(pkg.supportedSubpaths).not.toContain(internal);
      expect(pkg.subpaths.map(({ subpath }) => subpath)).not.toContain(internal);
    }
  }
});

test('published API source links use repository-relative paths', () => {
  const invalid = exports
    .map(({ source }) => source.path)
    .filter((path) => win32.isAbsolute(path) || /^[a-z]:/i.test(path) || path.includes('\\'));
  expect(invalid).toEqual([]);
});

test('each authored API description applies to one source declaration across its exports', () => {
  const sourceGroups = Map.groupBy(exports, apiReferenceSourceKey);
  const authored = new Set([...chineseExportSummaries.keys(), ...englishExportOverrides.keys()]);
  for (const key of authored) {
    const rows = sourceGroups.get(key) ?? [];
    const declarations = new Set(rows.map(({ source }) => `${source.path}:${source.line}`));
    expect(declarations.size, `${key} source declarations`).toBe(1);
    expect(new Set(rows.map((row) => row.summary)).size, `${key} source notes`).toBe(1);
  }
});

test('the same export fragments offer concise descriptions in both languages', () => {
  const missing: string[] = [];
  for (const exported of exports) {
    const english = apiReferencePreview(exported, 'en');
    const chinese = apiReferencePreview(exported, 'zh');
    if (Boolean(english) !== Boolean(chinese)) missing.push(exported.anchor);
    if (chinese) expect(chinese, exported.anchor).toMatch(/\p{Script=Han}/u);
  }
  expect(missing).toEqual([]);
});

test('published option paths spell computed keys without compiler-generated symbol IDs', () => {
  const names = exports.flatMap((row) => row.options.map((option) => option.name));
  expect(names.filter((name) => /__@|\.\[/.test(name))).toEqual([]);
  expect(names).toContain('key');
  expect(names.filter((name) => /^(key\[Symbol\.|status\.toFixed)/.test(name))).toEqual([]);
  expect(names).toContain('[Symbol.iterator]');
});

test('the reference distinguishes file configuration from the Vite plugin and platform parameters', () => {
  const options = (anchor: string) =>
    Object.fromEntries(
      exports.find((row) => row.anchor === anchor)!.options.map(({ name, type }) => [name, type]),
    );
  const config = options('api-router-root-OpenElementUserConfig');
  const plugin = options('api-router-vite-openElement');
  expect(config['dirs.routes']).toBe('string');
  expect(config['criticalAssets.styles']).toBeUndefined();
  expect(plugin['criticalAssets.styles']).toBeDefined();
  expect(config.renderer).toBe('"native"');
  expect(plugin.renderer).toBe(config.renderer);
  expect(options('api-router-server-runtime-createRequestScope')).toEqual({});
});

test('the reference escapes authored text and preserves a unique fragment for every re-export', () => {
  const item = { name: 'read', summary: '<script>unsafe()</script>', preview: 'read<T>()' };
  const render = (anchor: string) =>
    renderApiReference([
      {
        id: 'reader',
        name: 'reader',
        subpaths: [
          { label: 'root', exports: [{ ...item, anchor: 'read' }] },
          { label: './client', exports: [{ ...item, anchor }] },
        ],
      },
    ]);
  const html = render('read-client');
  expect(html).toContain('id="read-client"');
  expect(html).toContain('href="#read"');
  expect(html.match(/&lt;script/g)).toHaveLength(1);
  expect(html).not.toContain('<script>');
  expect(() => render('read')).toThrow(/duplicate/);
  expect(() => render('bad" onclick="')).toThrow(/invalid/);
});
