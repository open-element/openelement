/**
 * Repo-wide private-walk boundary (audit DUP-09 class).
 *
 * Package identity is resolved through the host contract, not a private walk:
 * the Compiler's `src/internal/package-identity.ts` wraps Node's standard
 * `module.findPackageJSON()` (nearest package scope / bare-specifier
 * resolution) and is exported as `@openelement/compiler/internal/package-identity`, so
 * both the Compiler's producer build and the Router (through its
 * `vite/internal/package-identity.ts` façade) read the same facts. NO
 * production file may carry a package.json ancestry loop (the retired shape: a
 * `for(;;)`/`while` loop that joins node_modules and climbs with dirname);
 * the controls below cover both the Router and Compiler variants.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { discoverSourcePaths } from './check-file-size.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..');

/** Source roots the rule covers; tests/fixtures are separate surfaces. */
const ROOTS = ['packages', 'apps', 'tools', 'www'] as const;

/** Reviewed non-ancestry harnesses whose loops the detector matches by shape only. */
const ALLOWED = new Map<string, string>([
  [
    'tools/release/consumer-packed-dev-signal.ts',
    'packed consumer harness: install-tree climb for a dev-signal probe (not package identity)',
  ],
  [
    'tools/release/check-package-graph.ts',
    'release gate: reads workspace manifests/configs; its dirname loop is a directory listing, not ancestry',
  ],
  [
    'tools/repo/docs-index.ts',
    'docs link resolver: dirname resolves relative link targets, not package ancestry',
  ],
]);

function isProductionSource(path: string): boolean {
  if (!ROOTS.some((root) => path.startsWith(`${root}/`))) return false;
  if (path === 'tools/repo/private-walk-boundary.test.ts') return false;
  // The package guards covered every .ts file in both source trees.
  if (/^packages\/(?:compiler|router)\/src\/.*\.ts$/u.test(path)) return true;
  return (
    /\.(?:ts|tsx|mts|cts)$/u.test(path) &&
    !/\/(?:node_modules|dist|dist-public|__tests__|__wtr__|fixtures|tests)\//u.test(path)
  );
}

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

test('the detector rejects the retired Router pre-bundle walk (negative control)', () => {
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

test('the detector rejects the retired bounded Compiler walk (negative control)', () => {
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

test('NO production file carries a package.json ancestry loop', async () => {
  const privateWalks: string[] = [];
  const seen = new Set<string>();
  for (const path of await discoverSourcePaths(REPO_ROOT)) {
    if (!isProductionSource(path)) continue;
    const source = readFileSync(join(REPO_ROOT, path), 'utf8');
    if (!loopBodies(source).some(carriesPackageAncestryWalk)) continue;
    seen.add(path);
    if (!ALLOWED.has(path)) privateWalks.push(path);
  }
  expect(privateWalks, 'production package.json/node_modules ancestry loops').toEqual([]);
  // The host-contract adapter must be the thing that answers package identity:
  // it exists, delegates to `module.findPackageJSON`, and carries no loop.
  const adapter = join(REPO_ROOT, 'packages/compiler/src/internal/package-identity.ts');
  const adapterSource = readFileSync(adapter, 'utf8');
  expect(adapterSource).toContain("from 'node:module'");
  expect(adapterSource).toContain('findPackageJSON');
  expect(
    loopBodies(adapterSource).some(carriesPackageAncestryWalk),
    'the adapter delegates to the host instead of walking',
  ).toBe(false);
  // Every waiver must still spell the detector shape (no dead waivers).
  for (const [path, reason] of ALLOWED) {
    expect(seen.has(path), `${path} still carries its reviewed loop shape (${reason})`).toBe(true);
  }
});
