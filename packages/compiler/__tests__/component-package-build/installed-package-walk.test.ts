/**
 * DUP-09 — the producer delegates package resolution to the shared host
 * adapter and adds its own fail-closed diagnostics. Exercise installed runtime
 * lookup, protocol ownership and deep library layouts through the producer.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import {
  resolveProtocolVersion,
  resolveRuntimeFromLibrary,
} from '../../src/internal/compiler/component-package-build/installed-package.ts';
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

test('rule: the host resolution is not artificially bounded (deep library roots resolve)', () => {
  const root = scratch();
  installRuntime(root, '9.9.9-fixture');
  // The host contract (Node's package scope / bare-specifier resolution) has no
  // project-defined depth cap; the previous 12-level walker is gone. A deep but
  // legal library root must resolve through the same resolver.
  let deep = root;
  for (let level = 0; level < 13; level += 1) deep = join(deep, 'n');
  mkdirSync(deep, { recursive: true });
  expect(resolveRuntimeFromLibrary(deep)).toEqual({
    root: posix(join(root, 'node_modules/@openelement/element')),
    name: '@openelement/element',
    version: '9.9.9-fixture',
  });
});

test('guard: installed-package.ts consumes the shared walker (no private copy)', () => {
  const source = readFileSync(
    join(
      REPO_ROOT,
      'packages/compiler/src/internal/compiler/component-package-build/installed-package.ts',
    ),
    'utf8',
  );
  expect(source).toContain("from '../../package-identity.ts'");
});
