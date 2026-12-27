/**
 * Entry module-graph boundary: prove with a REAL static import-graph walk —
 * not bundle string greps — that
 *
 *   1. the @openelement/element/html leaf exports the real renderer and the
 *      generated router entries stay free of the Native Element/Compiler
 *      packages; these are the leaves third-party Web Component hosts consume;
 *   2. (negative control) the generated native server entry's graph DOES reach
 *      the kernel — the walk can find it when it is actually present.
 *
 * Resolution mirrors what consumers get: package subpaths resolve through the
 * generated export map (generated-export-files.ts — the same map the adapter
 * aliases and the packed artifacts' package.json exports derive from), and
 * relative imports resolve on the real file system.
 */

import { readFileSync, statSync } from 'node:fs';
import { expect, test } from 'vitest';
import { dirname, resolve } from 'node:path';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { OPENELEMENT_EXPORT_FILES } from '../src/vite/generated-export-files.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

const REPO_ROOT = new URL('../../../', import.meta.url).pathname;

/** Static import/export specifiers of one module (side-effect imports included;
 *  statement-level `import type`/`export type` edges are erased at runtime and
 *  excluded — inline `type` specifiers in a value import keep the edge). */
function extractSpecifiers(source: string): string[] {
  const specs = new Set<string>();
  for (const match of source.matchAll(
    /(?:^|[;}])([\s]*)(?:import|export)\s+(?!type[\s{])(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm,
  )) {
    specs.add(match[2]);
  }
  return [...specs];
}

/**
 * Resolve a specifier to a repo file, or null when it is external to the
 * boundary claim (npm:/node: runtime deps, and the @openelement/generated/*
 * build-time aliases produced by the adapter itself).
 */
function resolveSpecifier(spec: string, fromFile: string): string | null {
  if (spec.startsWith('.')) {
    const target = resolve(dirname(fromFile), spec);
    // Generated entries import the app's route modules relatively; the test
    // fixtures are virtual, so only on-disk files join the walk.
    try {
      return statSync(target).isFile ? target : null;
    } catch {
      return null;
    }
  }
  const pkgMatch = spec.match(/^@openelement\/(element|router|compiler|protocol)(\/.*)?$/);
  if (!pkgMatch) return null;
  const [, pkg, suffix] = pkgMatch;
  // The generated export map keys are bare ('document', 'router/http', '.').
  const key = suffix ? suffix.slice(1) : '.';
  const file = OPENELEMENT_EXPORT_FILES[pkg]?.[key];
  if (!file) {
    throw new Error(`unmapped @openelement specifier in graph walk: ${spec} (from ${fromFile})`);
  }
  return resolve(REPO_ROOT, 'packages', pkg, file);
}

function walkModuleGraph(roots: string[]): { seen: Set<string>; parents: Map<string, string> } {
  const seen = new Set<string>();
  const parents = new Map<string, string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const spec of extractSpecifiers(source)) {
      const target = resolveSpecifier(spec, file);
      if (target && !seen.has(target)) {
        if (!parents.has(target)) parents.set(target, file);
        stack.push(target);
      }
    }
  }
  return { seen, parents };
}

/** The compiled runtime kernel that the kernel-free leaves must never reach. */
const KERNEL = [
  /packages\/element\/src\/index\.ts$/, // the runtime barrel
  /packages\/element\/src\/internal\/compiled\//, // the Part Program kernel/serializer
  /packages\/element\/src\/internal\/signal\//, // the signal engine
];

const pageRoutes: RouteEntry[] = [
  {
    path: '/notes',
    filePath: 'notes.ts',
    type: 'page',
    varName: 'pageNotes',
    pageDefinition: true,
  },
];

/** Files a module specifiers' map directly to repo files (generated entries import bare specifiers). */
function graphRootsFromGenerated(source: string): string[] {
  const roots: string[] = [];
  for (const spec of extractSpecifiers(source)) {
    const target = resolveSpecifier(spec, REPO_ROOT);
    if (target) roots.push(target);
  }
  return roots;
}

test.each([
  '.',
  'http',
  'client',
  'middleware',
  'lit',
  'lit/hydrate',
  'hono',
  'cli/start',
  'cli/dev',
  'cli/build',
  'internal/document',
  'internal/nitro-mount',
  'vite/http',
])('router %s loads without Native packages', (key) => {
  // The lifecycle CLI modules are bin-only (not package exports); their
  // sources still belong to the kernel-free graph.
  const file = key.startsWith('cli/') ? `src/${key}.ts` : OPENELEMENT_EXPORT_FILES.router![key]!;
  const { seen } = walkModuleGraph([resolve(REPO_ROOT, 'packages/router', file)]);
  expect([...seen].filter((path) => /packages\/(element|compiler)\//.test(path))).toEqual([]);
});

test('element/html exports the renderer', () => {
  const html = walkModuleGraph([resolve(REPO_ROOT, 'packages/element/src/html.ts')]);
  expect(
    html.seen.has(
      resolve(REPO_ROOT, 'packages/element/src/internal/compiled/server/render-pipeline.ts'),
    ),
  ).toBeTruthy();
  expect(
    html.seen.has(resolve(REPO_ROOT, 'packages/element/src/internal/core/html-escape.ts')),
    'html leaf must reach the single wrapInDocument implementation',
  ).toBeTruthy();
});

test('negative control: the native server entry graph DOES reach the kernel', () => {
  const nativeEntry = renderEntry(buildEntryDescriptor(pageRoutes, { ssg: true }));
  const graph = walkModuleGraph(graphRootsFromGenerated(nativeEntry));
  const reachesKernel = [...graph.seen].some((file) =>
    KERNEL.some((pattern) => pattern.test(file)),
  );
  expect(reachesKernel, 'the walk must find the compiled kernel when it is present').toEqual(true);
});
