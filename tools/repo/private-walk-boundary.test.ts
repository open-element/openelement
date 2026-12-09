/**
 * Repo-wide private-walk boundary (audit DUP-09 class).
 *
 * Package identity may only be resolved through the ONE owner module of the
 * repository: the Compiler's `src/package-identity.ts`. That module is Node-only
 * and exported as `@openelement/compiler/package-identity`, so both the
 * Compiler's producer build and the Router (through its
 * `vite/internal/package-identity.ts` façade, which re-exports it) read the same
 * bounded ancestry rule. Every other source file must read package ancestry
 * through that owner; a new private node_modules/package.json walk (the retired
 * shape: a `for(;;)`/`while` loop that joins node_modules and climbs with
 * dirname) is a second truth and reds here. The per-package guards (router,
 * compiler) keep their own negative controls; this file extends the same
 * detector to the whole repository so a walk cannot appear in apps/, tools/ or
 * www/ either.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, test } from 'vitest';

const REPO_ROOT = join(import.meta.dirname!, '..', '..');

/**
 * The guard's key form: repo-relative with forward slashes. `ALLOWED` keys and
 * the self-exclusion literal are POSIX-spelled, so the walked path must be
 * normalized before comparison — on win32 `relative()` answers
 * `tools\repo\…` and every literal comparison below would silently miss.
 */
const posix = (value: string): string => value.split(sep).join('/');

/** Source roots the rule covers; tests/fixtures are separate surfaces. */
const ROOTS = ['packages', 'apps', 'tools', 'www'] as const;

/** The ONE owner of the package-ancestry walk, plus the browser negative-proof harness. */
const ALLOWED = new Map<string, string>([
  [
    'packages/compiler/src/package-identity.ts',
    'Compiler-owned package-identity ONE owner (DUP-09; consumed by the Router façade)',
  ],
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

function sourceFiles(directory: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'dist' || entry === 'dist-public') continue;
    const file = join(directory, entry);
    let stats;
    try {
      stats = statSync(file);
    } catch {
      continue;
    }
    if (stats.isDirectory()) {
      if (
        entry === '__tests__' ||
        entry === '__wtr__' ||
        entry === 'fixtures' ||
        entry === 'tests'
      ) {
        continue;
      }
      sourceFiles(file, out);
    } else if (/\.(?:ts|tsx|mts|cts)$/u.test(entry)) {
      out.push(file);
    }
  }
  return out;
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

test('the detector rejects the retired private walk (negative control)', () => {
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

test('package.json ancestry walks exist ONLY in the sanctioned owner modules', () => {
  const privateWalks: string[] = [];
  const seen = new Set<string>();
  for (const root of ROOTS) {
    for (const file of sourceFiles(join(REPO_ROOT, root))) {
      const relativePath = posix(relative(REPO_ROOT, file));
      // This guard's own negative-control literal spells the retired walk.
      if (relativePath === 'tools/repo/private-walk-boundary.test.ts') continue;
      const source = readFileSync(file, 'utf8');
      if (!loopBodies(source).some(carriesPackageAncestryWalk)) continue;
      seen.add(relativePath);
      if (!ALLOWED.has(relativePath)) privateWalks.push(relativePath);
    }
  }
  expect(privateWalks, 'private package.json/node_modules ancestry walks').toEqual([]);
  // The allowlist must stay live: the ONE owner must still EXIST and still
  // CARRY the detector-matching walk (a moved/deleted walker leaves the seam
  // unowned), and a harness waiver must still spell a walk (no dead waivers).
  const OWNERS = new Set(['packages/compiler/src/package-identity.ts']);
  for (const [path, reason] of ALLOWED) {
    if (OWNERS.has(path)) {
      expect(existsSync(join(REPO_ROOT, path)), `${path} still exists (${reason})`).toBe(true);
      expect(seen.has(path), `${path} still carries the package ancestry walk (${reason})`).toBe(
        true,
      );
    } else {
      expect(seen.has(path), `${path} still carries its walk (${reason})`).toBe(true);
    }
  }
});
