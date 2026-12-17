/**
 * P8 guard for the sideEffects seam (see docs/architecture/seams.md).
 *
 * The `sideEffects` declaration in package.json is read by bundlers for in-repo
 * builds (vite resolves this package from source), while the packed artifact
 * carries its own compiled-.js mirror written by the release manifest
 * (tools/release/npm-manifest.ts packedMetadata). One side without the other is
 * the #1425 incident: the claim install tree-shaken out of consumer bundles
 * while the artifact still looked correct.
 *
 * This test is the source-side guard: every module-scope side effect that
 * exists in src/ — a bare side-effect import, or a module-scope
 * `install<Something>(...)` call — must be named in the declaration, together
 * with the module that performs the bare import (a side-effect-free importer
 * loses it, so the importer edge is declared too). The source and packed
 * scans share the same AST matcher for module-scope installers.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { packedMetadata } from '../../../tools/release/npm-manifest.ts';
import ts from 'typescript';
import { parseTypeScript } from '../../../tools/lib/typescript-ast.ts';
import { findModuleScopeSeamInstalls } from '../../../tools/release/pack-surface-scan.ts';

const PKG_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/\/+$/, '');

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) listSourceFiles(path, out);
    else if (entry.name.endsWith('.ts')) out.push(path);
  }
  return out;
}

/** Package-relative './src/…' form of an absolute path under the package. */
function declaredForm(absolutePath: string): string {
  return `./${relative(PKG_DIR, normalize(absolutePath)).replaceAll('\\', '/')}`;
}

const manifest = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8')) as {
  sideEffects?: unknown;
};

test('Element declares its import-time effects the same way in source and packed consumers', () => {
  expect(manifest.sideEffects).toBe(false);
  expect(packedMetadata('@openelement/element').sideEffects).toBe(false);
});

function undeclaredSideEffects(
  file: string,
  text: string,
  declared: ReadonlySet<string>,
): string[] {
  const source = parseTypeScript(text, file);
  const undeclared: string[] = [];
  const modulePath = declaredForm(file);
  const requireDeclared = (path: string, why: string): void => {
    if (!declared.has(path)) undeclared.push(`${path} — ${why}`);
  };

  for (const install of findModuleScopeSeamInstalls(source)) {
    requireDeclared(modulePath, `module-scope install ${install}`);
  }
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      statement.importClause ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith('.')) continue;
    requireDeclared(
      declaredForm(join(dirname(file), specifier)),
      `target of the bare import in ${modulePath}`,
    );
    requireDeclared(modulePath, 'module containing a bare side-effect import');
  }
  return undeclared;
}

test('every module-scope side effect in src/ is declared (#1425 class)', () => {
  const declared = new Set<string>(Array.isArray(manifest.sideEffects) ? manifest.sideEffects : []);
  const sources = listSourceFiles(join(PKG_DIR, 'src'));
  expect(sources.length).toBeGreaterThan(0);
  expect(
    sources.flatMap((file) => undeclaredSideEffects(file, readFileSync(file, 'utf8'), declared)),
  ).toEqual([]);
});

test('the source scan detects an undeclared installer and relative bare import', () => {
  const file = join(PKG_DIR, 'src', 'probe.ts');
  expect(
    undeclaredSideEffects(file, 'installClaimExecutor();\nimport "./effects.ts";', new Set()),
  ).toEqual([
    expect.stringContaining('module-scope install installClaimExecutor()'),
    expect.stringContaining('target of the bare import'),
    expect.stringContaining('module containing a bare side-effect import'),
  ]);
});
