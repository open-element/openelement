/**
 * TypeScript compiler API ownership (B2-01).
 *
 * The Compiler package owns the one TypeScript compiler API dependency and
 * exposes it to Router through `@openelement/compiler/internal/typescript`.
 * Router's Native `/vite` scanners import it from there, so a Router install
 * for Route Mode, the explicit HTTP entry or the server runtime carries no
 * TypeScript compiler. These tests read the boundary the way its consumers
 * do: the published dependency derivation that writes the packed manifest,
 * the source imports it scans, and the module identity Router receives.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import ts from 'typescript';
import compilerTypeScript from '@openelement/compiler/internal/typescript';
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

test('Router source imports the TypeScript API only through the Compiler entry', () => {
  const direct: string[] = [];
  let borrowed = 0;
  for (const file of sourceFiles(ROUTER_SRC)) {
    for (const { value } of extractStaticModuleSpecifiers(readFileSync(file, 'utf8'), file)) {
      if (value === 'typescript' || value.startsWith('typescript/')) {
        direct.push(file.slice(REPO.length + 1));
      }
      if (value === '@openelement/compiler/internal/typescript') borrowed++;
    }
  }
  expect(direct, 'import from @openelement/compiler/internal/typescript instead').toEqual([]);
  // Guard the guard: the Native scanners really do use the shared entry.
  expect(borrowed).toBeGreaterThan(0);
});

test('the Compiler entry is the same TypeScript module the Compiler parses with', () => {
  expect(compilerTypeScript).toBe(ts);
  expect(typeof compilerTypeScript.createSourceFile).toBe('function');
});

test('the packed Router manifest carries no TypeScript dependency; the Compiler does', async () => {
  const dependencies = deriveAllDependencies(
    await readPackages(join(REPO, 'packages')),
    repoDepsIo(),
  );
  const router = dependencies.get('@openelement/router');
  const compiler = dependencies.get('@openelement/compiler');
  expect(router, 'Router dependencies derive').toBeDefined();
  expect(Object.keys(router!)).not.toContain('typescript');
  expect(compiler?.typescript).toBe('npm:@typescript/typescript6@>=6.0.2');
  const manifest = JSON.parse(
    readFileSync(join(REPO, 'packages', 'router', 'package.json'), 'utf8'),
  ) as { dependencies?: Record<string, string> };
  expect(manifest.dependencies?.typescript).toBeUndefined();
});
