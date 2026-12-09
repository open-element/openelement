/**
 * DUP-09 (Compiler half) — the producer's package.json ancestry answers come
 * from the ONE shared walker.
 *
 * `component-package-build/installed-package.ts` used to carry two hand-written
 * ancestor loops (the Node-style `node_modules` search and the nearest owning
 * manifest), each with its own termination rule. The bounded walk now lives in
 * this package's `src/package-identity.ts` (exported as
 * `@openelement/compiler/package-identity`), which the Router consumes through
 * its façade; `installed-package.ts` only applies the producer's fail-closed
 * policy on top of it. This suite pins the observable contract of both queries
 * (the install tree is searched like Node does, the nearest owning manifest
 * anchors the protocol copy, a missing install fails closed with the coded
 * diagnostic, a deep-but-legal layout still resolves inside the documented
 * bound), the shared bound constant, and that no compiler source keeps a
 * private walk.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import {
  resolveProtocolVersion,
  resolveRuntimeFromLibrary,
} from '../../src/internal/compiler/component-package-build/installed-package.ts';
import { PACKAGE_ANCESTRY_DEPTH_LIMIT } from '../../src/package-identity.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC } from '../../src/package.ts';
import { REPO_ROOT, expectBuildError } from './testlib.ts';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The walkers' documented answer spelling: forward slashes on every platform. */
const posix = (value: string): string => value.split(sep).join('/');

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), 'oe-installed-package-'));
  roots.push(root);
  return root;
}

function write(path: string, content: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
  return path;
}

/** Install one fake `@openelement/element` copy under `root/node_modules`. */
function installRuntime(root: string, version: string): void {
  write(
    join(root, 'node_modules/@openelement/element/package.json'),
    JSON.stringify({ name: '@openelement/element', version }),
  );
}

test('rule: the runtime is resolved from the installed node_modules tree like Node', () => {
  const root = scratch();
  installRuntime(root, '9.9.9-fixture');
  // The library root is several directories below the install tree: the walk
  // climbs until the ancestor that carries node_modules.
  const libraryRoot = join(root, 'examples', 'deep', 'library');
  write(join(libraryRoot, 'package.json'), JSON.stringify({ name: 'library' }));
  expect(resolveRuntimeFromLibrary(libraryRoot)).toEqual({
    root: posix(join(root, 'node_modules/@openelement/element')),
    name: '@openelement/element',
    version: '9.9.9-fixture',
  });
});

test('rule: a missing runtime fails closed with the producer diagnostic', () => {
  const root = scratch();
  const libraryRoot = join(root, 'library');
  write(join(libraryRoot, 'package.json'), JSON.stringify({ name: 'library' }));
  const error = expectBuildError(
    () => resolveRuntimeFromLibrary(libraryRoot),
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
  );
  expect(error.message).toContain('@openelement/element');
});

test('rule: the protocol generation resolves to the compiler’s own installed copy', () => {
  const protocolManifest = JSON.parse(
    readFileSync(join(REPO_ROOT, 'packages/protocol/package.json'), 'utf8'),
  ) as { version?: unknown };
  expect(typeof protocolManifest.version).toBe('string');
  expect(resolveProtocolVersion()).toBe(protocolManifest.version);
});

test('rule: the documented ancestry bound is the fixed constant (12), not a local choice', () => {
  expect(PACKAGE_ANCESTRY_DEPTH_LIMIT).toBe(12);
});

test('rule: both package queries are bounded at the documented depth (literal 12 beyond, 1 inside)', () => {
  const root = scratch();
  installRuntime(root, '9.9.9-fixture');
  // Literal depth, NOT derived from the constant: raising the bound would
  // resolve the deep start (red). Twelve directories below the install tree is
  // one more than the shared walk probes, so the runtime is not found and the
  // producer fails closed with its coded diagnostic instead of guessing.
  let deep = root;
  for (let level = 0; level < 12; level += 1) deep = join(deep, 'n');
  mkdirSync(deep, { recursive: true });
  expectBuildError(
    () => resolveRuntimeFromLibrary(deep),
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_UNRESOLVED,
  );
  // One directory inside the bound resolves through the same ONE walk.
  const shallow = join(root, 'n');
  mkdirSync(shallow, { recursive: true });
  expect(resolveRuntimeFromLibrary(shallow)).toEqual({
    root: posix(join(root, 'node_modules/@openelement/element')),
    name: '@openelement/element',
    version: '9.9.9-fixture',
  });
});

/** Every source file under a directory (recursive). */
function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (entry.name.endsWith('.ts')) files.push(path);
  }
  return files;
}

/** The index closing `openIndex`'s delimiter, or -1 when the body never closes. */
function matchingDelimiter(source: string, openIndex: number, open: string, close: string): number {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    const character = source.charAt(index);
    if (character === open) depth += 1;
    else if (character === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** Every loop body in a TypeScript source, brace-matched from its header. */
function loopBodies(source: string): string[] {
  const bodies: string[] = [];
  const header = /\b(?:for|while)\s*\(/gu;
  for (let match = header.exec(source); match !== null; match = header.exec(source)) {
    const open = match.index + match[0].length - 1;
    const close = matchingDelimiter(source, open, '(', ')');
    if (close < 0) continue;
    let cursor = close + 1;
    while (cursor < source.length && /\s/u.test(source.charAt(cursor))) cursor += 1;
    const end =
      source.charAt(cursor) === '{'
        ? matchingDelimiter(source, cursor, '{', '}')
        : source.indexOf(';', cursor);
    if (end < 0) continue;
    bodies.push(source.slice(cursor, end + 1));
    header.lastIndex = end + 1;
  }
  return bodies;
}

/** Whether one loop body walks package.json/node_modules ancestry. */
function carriesPackageAncestryWalk(body: string): boolean {
  return /\bdirname\s*\(/u.test(body) && /['"](?:node_modules|package\.json)['"]/u.test(body);
}

test('guard: the detector rejects a retired private walk (negative control)', () => {
  // The producer carried this shape twice before DUP-09: an ancestry loop that
  // joins node_modules and climbs with dirname. The structural guard below is
  // only meaningful if the detector sees it.
  const retired = [
    'let current = startDir;',
    'for (let depth = 0; depth < 12; depth++) {',
    "  const candidate = join(current, 'node_modules', ...name.split('/'));",
    "  if (existsSync(join(candidate, 'package.json'))) return candidate;",
    '  const parent = dirname(current);',
    '  if (parent === current) break;',
    '  current = parent;',
    '}',
  ].join('\n');
  expect(loopBodies(retired).some(carriesPackageAncestryWalk)).toBe(true);
});

test('guard: the producer’s package ancestry walks ONLY through the ONE shared module', () => {
  const compilerSrc = join(REPO_ROOT, 'packages/compiler/src');
  // Absolute-path equality, not a repo-relative string suffix: on win32
  // `relative()` spells the walked file `packages\compiler\…`, so a POSIX-literal
  // comparison would silently mis-handle the walked path. The owner is the ONE
  // shared module (excluded because its walks are exactly what the detector
  // matches); every other compiler source — installed-package.ts included —
  // must read package ancestry through it.
  const owner = join(compilerSrc, 'package-identity.ts');
  const ownerSource = readFileSync(owner, 'utf8');
  expect(
    loopBodies(ownerSource).some(carriesPackageAncestryWalk),
    'the ONE owner still carries the walk',
  ).toBe(true);
  const privateWalks: string[] = [];
  for (const file of sourceFiles(compilerSrc)) {
    if (file === owner) continue;
    const source = readFileSync(file, 'utf8');
    if (loopBodies(source).some(carriesPackageAncestryWalk)) {
      privateWalks.push(posix(relative(REPO_ROOT, file)));
    }
  }
  expect(privateWalks).toEqual([]);
});

test('guard: installed-package.ts consumes the shared walker (no private copy)', () => {
  const source = readFileSync(
    join(
      REPO_ROOT,
      'packages/compiler/src/internal/compiler/component-package-build/installed-package.ts',
    ),
    'utf8',
  );
  expect(source).toContain("from '../../../package-identity.ts'");
  // Its policy layer carries no walk of its own: the structural guard above
  // would red it, and this assertion names the delegation directly.
  expect(loopBodies(source).some(carriesPackageAncestryWalk)).toBe(false);
});
