import { win32 } from 'node:path';
import { expect, test } from 'vitest';
import { apiReference } from '../app/data/_generated-api-reference.ts';
import { englishExportOverrides } from '../app/data/api-reference-en.ts';
import { apiReferencePreview, apiReferenceSourceKey } from '../app/data/api-reference-previews.ts';
import { chineseExportSummaries } from '../app/data/api-reference-zh.ts';

type ExportRow = {
  name: string;
  anchor: string;
  source: { path: string; line: number };
  summary: string;
  options: readonly { name: string }[];
};

const exports = apiReference.packages.flatMap<ExportRow>((pkg) =>
  pkg.subpaths.flatMap<ExportRow>((subpath) => subpath.exports),
);

test('internal import targets are marked in the inventory and excluded from author declarations', () => {
  const compiler = apiReference.packages.find((pkg) => pkg.id === 'compiler');
  const element = apiReference.packages.find((pkg) => pkg.id === 'element');
  expect(compiler?.internalSubpaths).toEqual(['./internal/package-identity']);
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
  const names = (anchor: string) =>
    exports.find((row) => row.anchor === anchor)!.options.map(({ name }) => name);
  expect(names('api-router-root-defineConfig')).toContain('dirs.routes');
  expect(names('api-router-root-defineConfig')).not.toContain('inject.stylesheets');
  expect(names('api-router-vite-openElement')).toContain('inject.stylesheets');
  expect(names('api-router-server-runtime-createRequestScope')).toEqual([]);
});
