/**
 * DUP-09 — ONE package.json ancestry walker.
 *
 * The Router build asks two questions all over its discovery passes: "what
 * package owns this module?" and "where is the installed copy of package X?".
 * Before `package-identity.ts` became the ONE walker, four hand-written walks
 * answered them with drifted bounds (12 vs 16 levels), drifted name rules
 * (nearest manifest vs manifest naming a package vs an installed
 * `node_modules` search) and two private copies inside the generated identity
 * normalization.
 *
 * The ONE implementation now lives in the Compiler package
 * (`@openelement/compiler/package-identity`), consumed by the Compiler's
 * producer build and by this package's `vite/internal/package-identity.ts`
 * façade. This suite pins the rule table through the Router façade (the same
 * functions every Router consumer imports): nearest named manifest, nearest
 * package root, name-matching root with a directory memo, the Node-style
 * `node_modules` search, the documented depth bound, the "an unreadable
 * manifest is not an anchor" rule, and the separator rule (every walk
 * normalizes the caller's spelling, so a Windows `\` id and a POSIX `/` id name
 * the same package on every platform). It also pins that the façade DELEGATES
 * (same function identity as the shared module) and that no Router source
 * carries a private package-ancestry loop of its own.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';
import * as sharedPackageIdentity from '@openelement/compiler/package-identity';
import {
  PACKAGE_ANCESTRY_DEPTH_LIMIT,
  installedPackageManifest,
  installedPackageRoot,
  nearestPackageRoot,
  owningPackageName,
  owningPackageRoot,
  packageNameAt,
  readPackageManifestAt,
} from '../src/vite/internal/package-identity.ts';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Create one scratch tree and return its root. */
function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), 'oe-package-identity-'));
  roots.push(root);
  return root;
}

/** Write a file (creating parents) and return its path. */
function write(path: string, content: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
  return path;
}

/** One package dir (`package.json` + one module file). */
function packageDir(root: string, relativePath: string, manifest: unknown): string {
  const dir = join(root, relativePath);
  write(join(dir, 'package.json'), JSON.stringify(manifest));
  return dir;
}

/**
 * The walkers' documented answer spelling: forward slashes on every platform
 * (`pathe` normalizes the caller's spelling before it reads). Expectations
 * built with native `node:path` are converted through this helper, so the
 * suite compares the RULE (one normalized spelling) rather than the host's
 * separator — a win32 `join()` answer (`C:\…`) must equal a pathe answer
 * (`C:/…`).
 */
const posix = (value: string): string => value.split(sep).join('/');

test('rule: readPackageManifestAt answers leniently (absent, unreadable, malformed -> undefined)', () => {
  const root = scratch();
  const valid = packageDir(root, 'valid', { name: 'acme-valid', version: '1.0.0' });
  expect(readPackageManifestAt(valid)).toEqual({ name: 'acme-valid', version: '1.0.0' });
  expect(readPackageManifestAt(join(root, 'missing'))).toBeUndefined();
  const broken = join(root, 'broken');
  write(join(broken, 'package.json'), '{ not json');
  expect(readPackageManifestAt(broken)).toBeUndefined();
  const scalar = join(root, 'scalar');
  write(join(scalar, 'package.json'), '"just a string"');
  expect(readPackageManifestAt(scalar)).toBeUndefined();
});

test('rule: the nearest manifest that NAMES a package wins; a malformed one is not an anchor', () => {
  const root = scratch();
  packageDir(root, '', { name: 'app-root' });
  packageDir(root, 'malformed-dir', { name: 'inner-app' });
  // Corrupt the inner manifest: the walk must keep going to the outer anchor.
  write(join(root, 'malformed-dir/package.json'), '{ broken');
  const deepFile = write(join(root, 'malformed-dir/deep/file.ts'), 'export const x = 1;\n');
  expect(owningPackageName(deepFile)).toBe('app-root');
  expect(packageNameAt(join(root, 'malformed-dir/deep'))).toBe('app-root');
  // Nearest package ROOT is a directory question, not a name question: the
  // malformed manifest still marks its directory as a package root.
  expect(nearestPackageRoot(deepFile)).toBe(posix(join(root, 'malformed-dir')));
});

test('rule: owningPackageRoot matches the manifest NAMING the package and memoizes the walk', () => {
  const root = scratch();
  packageDir(root, 'app/node_modules/@acme/leaf-kit', {
    name: '@acme/leaf-kit',
    version: '2.0.0',
  });
  const moduleFile = write(
    join(root, 'app/node_modules/@acme/leaf-kit/dist/leaf.js'),
    'export const leaf = 1;\n',
  );
  // The anchor is found by NAME, walking upward from the walked module (not by
  // a node_modules path guess, not by the file's nearest manifest).
  const cache = new Map<string, string | null>();
  expect(owningPackageRoot(moduleFile, '@acme/leaf-kit', cache)).toBe(
    posix(join(root, 'app/node_modules/@acme/leaf-kit')),
  );
  expect(cache.size).toBeGreaterThan(0);
  // A cached answer is served without touching the disk (the cache is the
  // walker's only state); the same root comes back.
  const warm = new Map(cache);
  expect(owningPackageRoot(moduleFile, '@acme/leaf-kit', warm)).toBe(
    posix(join(root, 'app/node_modules/@acme/leaf-kit')),
  );
  // A different package name misses and does not throw.
  expect(owningPackageRoot(moduleFile, '@acme/other')).toBeUndefined();
});

test('rule: installedPackageRoot walks the Node node_modules search path (scoped names included)', () => {
  const root = scratch();
  packageDir(root, 'node_modules/@openelement/element', {
    name: '@openelement/element',
    version: '1.2.3',
  });
  const nested = join(root, 'app/routes/docs');
  mkdirSync(nested, { recursive: true });
  expect(installedPackageRoot(nested, '@openelement/element')).toBe(
    posix(join(root, 'node_modules/@openelement/element')),
  );
  expect(installedPackageRoot(nested, '@openelement/missing')).toBeUndefined();
});

test('rule: installedPackageManifest validates the version it answers', () => {
  const root = scratch();
  packageDir(root, 'node_modules/@openelement/element', {
    name: '@openelement/element',
    version: '1.2.3',
  });
  expect(installedPackageManifest(root, '@openelement/element')).toEqual({
    root: posix(join(root, 'node_modules/@openelement/element')),
    name: '@openelement/element',
    version: '1.2.3',
  });
  // A manifest without a usable version is not a resolved install.
  const other = scratch();
  packageDir(other, 'node_modules/@openelement/element', { name: '@openelement/element' });
  expect(installedPackageManifest(other, '@openelement/element')).toBeUndefined();
});

test('rule: the documented ancestry bound is the fixed constant, not a local choice', () => {
  // Pinning the VALUE is what makes the convergence (12/16/unbounded -> 12)
  // regression-proof: a constant that moves while one walk keeps its own number
  // would otherwise stay green.
  expect(PACKAGE_ANCESTRY_DEPTH_LIMIT).toBe(12);
});

test('rule: every walk is bounded at the documented depth (literal 13 beyond, 1 inside)', () => {
  const root = scratch();
  packageDir(root, '', { name: 'app-root' });
  packageDir(root, 'node_modules/@openelement/element', {
    name: '@openelement/element',
    version: '1.2.3',
  });
  // Literal depths, NOT derived from the constant: raising the bound would
  // resolve the deep start (red), lowering it would miss the shallow start.
  // 13 directories below the tree: beyond the documented 12-ancestor bound, so
  // every walk answers "not found" instead of guessing.
  let deep = root;
  for (let level = 0; level < 13; level += 1) deep = join(deep, 'n');
  mkdirSync(deep, { recursive: true });
  const deepFile = join(deep, 'module.ts');
  expect(installedPackageRoot(deep, '@openelement/element')).toBeUndefined();
  expect(packageNameAt(deep)).toBeUndefined();
  expect(owningPackageName(deepFile)).toBeUndefined();
  expect(nearestPackageRoot(deepFile)).toBeUndefined();
  expect(owningPackageRoot(deepFile, 'app-root')).toBeUndefined();

  // One directory inside the bound resolves through every one of the four
  // rules: one rule set, one bound.
  const shallow = join(root, 'n');
  mkdirSync(shallow, { recursive: true });
  const shallowFile = join(shallow, 'module.ts');
  expect(installedPackageRoot(shallow, '@openelement/element')).toBe(
    posix(join(root, 'node_modules/@openelement/element')),
  );
  expect(packageNameAt(shallow)).toBe('app-root');
  expect(owningPackageName(shallowFile)).toBe('app-root');
  expect(nearestPackageRoot(shallowFile)).toBe(posix(root));
  expect(owningPackageRoot(shallowFile, 'app-root')).toBe(posix(root));
});

test('rule: an opposite-platform separator spelling names the same package (every walk normalizes)', () => {
  const root = scratch();
  packageDir(root, '', { name: 'windows-app' });
  const installed = packageDir(root, 'node_modules/@openelement/element', {
    name: '@openelement/element',
    version: '4.5.6',
  });
  const nativeFile = write(join(root, 'app/deep/file.ts'), 'export const x = 1;\n');
  // The OTHER platform's separator is the only variable: on win32 the build
  // hands Vite POSIX ids (`C:/…`), while on POSIX this string form is how the
  // same normalization rule is exercised on this host. `pathe` owns the rule,
  // so both spellings must answer the identical, POSIX-spelled package facts.
  const other = sep === '/' ? '\\' : '/';
  const windows = (value: string): string => value.split(sep).join(other);

  expect(packageNameAt(windows(dirname(nativeFile)))).toBe('windows-app');
  expect(owningPackageName(windows(nativeFile))).toBe('windows-app');
  expect(nearestPackageRoot(windows(nativeFile))).toBe(posix(root));
  expect(owningPackageRoot(windows(nativeFile), 'windows-app')).toBe(posix(root));
  expect(installedPackageRoot(windows(dirname(nativeFile)), '@openelement/element')).toBe(
    posix(installed),
  );
  expect(installedPackageManifest(windows(dirname(nativeFile)), '@openelement/element')).toEqual({
    root: posix(installed),
    name: '@openelement/element',
    version: '4.5.6',
  });

  // The per-build directory memo is keyed in the same normalized form: a
  // consumer that mixes the two spellings over one build must not fragment the
  // cache into two walks, and the cache keys never carry a backslash.
  const cache = new Map<string, string | null>();
  expect(owningPackageRoot(nativeFile, 'windows-app', cache)).toBe(posix(root));
  expect([...cache.keys()].every((key) => !key.includes('\\'))).toBe(true);
  const sizeAfterNative = cache.size;
  expect(owningPackageRoot(windows(nativeFile), 'windows-app', cache)).toBe(posix(root));
  expect(cache.size).toBe(sizeAfterNative);
});

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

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
    const block = source.charAt(cursor) === '{';
    const end = block ? matchingDelimiter(source, cursor, '{', '}') : source.indexOf(';', cursor);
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

test('guard: the detector rejects the retired private walk (negative control)', () => {
  // The exact shape @openelement/router's dev runtime pre-bundle decision used
  // before DUP-09: an unbounded `for (;;)` that joins node_modules and climbs
  // with dirname. The guard below is only meaningful if the detector sees it.
  const retired = [
    'let dir = resolve(root);',
    'for (;;) {',
    "  const candidate = join(dir, 'node_modules', name, 'package.json');",
    '  if (existsSync(candidate)) return candidate;',
    '  const parent = dirname(dir);',
    '  if (parent === dir) return undefined;',
    '  dir = parent;',
    '}',
  ].join('\n');
  expect(loopBodies(retired).some(carriesPackageAncestryWalk)).toBe(true);
});

test('guard: the Router façade delegates to the Compiler-owned shared walker', () => {
  // Every exported function is the SAME function object as the shared module's:
  // the Router keeps the names (and the per-build memo argument) but not a
  // copy. A re-implementation behind the façade reds this claim.
  expect(readPackageManifestAt).toBe(sharedPackageIdentity.readPackageManifestAt);
  expect(packageNameAt).toBe(sharedPackageIdentity.packageNameAt);
  expect(owningPackageName).toBe(sharedPackageIdentity.owningPackageName);
  expect(nearestPackageRoot).toBe(sharedPackageIdentity.nearestPackageRoot);
  expect(owningPackageRoot).toBe(sharedPackageIdentity.owningPackageRoot);
  expect(installedPackageRoot).toBe(sharedPackageIdentity.installedPackageRoot);
  expect(installedPackageManifest).toBe(sharedPackageIdentity.installedPackageManifest);
  expect(PACKAGE_ANCESTRY_DEPTH_LIMIT).toBe(sharedPackageIdentity.PACKAGE_ANCESTRY_DEPTH_LIMIT);
});

test('guard: Router sources carry NO private package ancestry walk', () => {
  const routerSrc = join(REPO_ROOT, 'packages/router/src');
  // The ONE walk lives in the Compiler package
  // (`@openelement/compiler/package-identity`); this package's
  // `vite/internal/package-identity.ts` is a re-export façade. No Router source
  // gets an exemption here: a loop matching the retired shape anywhere in the
  // package reds, and the only correct fix is to call the shared walker.
  const privateWalks: string[] = [];
  for (const file of sourceFiles(routerSrc)) {
    const source = readFileSync(file, 'utf8');
    if (loopBodies(source).some(carriesPackageAncestryWalk)) {
      privateWalks.push(posix(relative(REPO_ROOT, file)));
    }
  }
  expect(privateWalks).toEqual([]);
});
