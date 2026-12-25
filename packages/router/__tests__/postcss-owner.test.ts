/**
 * PostCSS and value-parser ownership (B2-02).
 *
 * The Compiler package owns `postcss` and `postcss-value-parser` and exposes
 * them to Router through `@openelement/compiler/internal/postcss`. Router's
 * Native `/vite` style plugins import them from there, so a Router install for
 * Route Mode, the explicit HTTP entry or the server runtime carries neither
 * package. These tests read the boundary the way its consumers do: the
 * published dependency derivation, the source imports it scans, and the
 * parser functions Router receives.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parseValue, postcss } from '@openelement/compiler/internal/postcss';
import { extractStaticModuleSpecifiers } from '../../../tools/lib/typescript-ast.ts';
import { readPackages } from '../../../tools/lib/package-graph.ts';
import {
  deriveAllDependencies,
  importsShapeFromPackageJson,
  type DeriveDepsIo,
} from '../../../tools/release/npm-manifest-dependencies.ts';

const REPO = join(import.meta.dirname, '..', '..', '..');
const ROUTER_SRC = join(REPO, 'packages', 'router', 'src');

function repoDepsIo(): DeriveDepsIo {
  const readJson = (path: string) =>
    JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const rootImports = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const merge = (manifest: Record<string, unknown>): void => {
      for (const section of ['dependencies', 'devDependencies'] as const) {
        const record = manifest[section] as Record<string, string> | undefined;
        for (const [name, value] of Object.entries(record ?? {})) {
          if (typeof value !== 'string') continue;
          if (value.startsWith('workspace:') || value.startsWith('catalog:')) continue;
          out[name] = `npm:${name}@${value}`;
        }
      }
    };
    merge(readJson(join(REPO, 'package.json')));
    for (const entry of readdirSync(join(REPO, 'packages'), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      merge(readJson(join(REPO, 'packages', entry.name, 'package.json')));
    }
    return out;
  };
  return {
    readPkgJson: (dir) => ({
      imports: importsShapeFromPackageJson(readJson(join(dir, 'package.json'))),
    }),
    readRootJson: () => ({ imports: rootImports() }),
    readSrcFiles: (dir) => sourceFiles(join(dir, 'src')).map((file) => readFileSync(file, 'utf8')),
  };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

test('Router source imports postcss and postcss-value-parser only through the Compiler entry', () => {
  const direct: string[] = [];
  let borrowed = 0;
  for (const file of sourceFiles(ROUTER_SRC)) {
    for (const { value } of extractStaticModuleSpecifiers(readFileSync(file, 'utf8'), file)) {
      if (
        value === 'postcss' ||
        value.startsWith('postcss/') ||
        value === 'postcss-value-parser' ||
        value.startsWith('postcss-value-parser/')
      ) {
        direct.push(`${file.slice(REPO.length + 1)} -> ${value}`);
      }
      if (value === '@openelement/compiler/internal/postcss') borrowed++;
    }
  }
  expect(direct, 'import from @openelement/compiler/internal/postcss instead').toEqual([]);
  // Guard the guard: the Native style plugins really do use the shared entry.
  expect(borrowed).toBeGreaterThan(0);
});

test('the Compiler entry exposes working PostCSS and value parsers', () => {
  expect(typeof postcss.parse).toBe('function');
  expect(typeof parseValue).toBe('function');
  const root = postcss.parse('a { color: red; }');
  expect(root.nodes.length).toBe(1);
  const parsed = parseValue('url("./a.png")');
  expect(parsed.nodes[0]?.type).toBe('function');
});

test('the packed Router manifest carries no PostCSS dependencies; the Compiler does', async () => {
  const dependencies = deriveAllDependencies(
    await readPackages(join(REPO, 'packages')),
    repoDepsIo(),
  );
  const router = dependencies.get('@openelement/router');
  const compiler = dependencies.get('@openelement/compiler');
  expect(router, 'Router dependencies derive').toBeDefined();
  expect(Object.keys(router!)).not.toContain('postcss');
  expect(Object.keys(router!)).not.toContain('postcss-value-parser');
  expect(compiler?.postcss).toMatch(/^>=8\.5\./);
  expect(compiler?.['postcss-value-parser']).toMatch(/^>=4\.2\./);
  const manifest = JSON.parse(
    readFileSync(join(REPO, 'packages', 'router', 'package.json'), 'utf8'),
  ) as { dependencies?: Record<string, string> };
  expect(manifest.dependencies?.postcss).toBeUndefined();
  expect(manifest.dependencies?.['postcss-value-parser']).toBeUndefined();
});
