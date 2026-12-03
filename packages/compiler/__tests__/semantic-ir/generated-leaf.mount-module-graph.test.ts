/**
 * The mount emitter split's module graph must stay acyclic.
 *
 * The split extracted one emitter family per module under the same `mount-`
 * prefix, and the dispatcher core (`mount-emission.ts`) imports the families it
 * dispatches to. The branch/list/recipe families recurse into a nested node
 * body through `mount-dispatch.ts`, which imports no family — that direction is
 * what keeps the nested-body callback from becoming a static cycle. The first
 * cut of the split carried three such cycles (safe only because every edge bound
 * a hoisted function declaration) and the R12 verification flagged them as
 * unguarded: one future edit converting an imported helper to a `const`/class
 * (or calling it at module-evaluation time) would turn the cycles into a TDZ
 * hazard with no test to stop it.
 *
 * This test parses the modules' own imports and fails if ANY cycle in the
 * generated-leaf module graph touches a `mount-` module — a cycle introduced
 * through a non-`mount-` helper counts too, because the graph is built over the
 * whole directory. It also pins the two structural facts that make the DAG
 * hold: the dispatch module imports no sibling module, and no family imports the
 * core.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

const LEAF_DIR = fileURLToPath(
  new URL('../../src/internal/compiler/semantic-ir/generated-leaf/', import.meta.url),
);

/** The same-directory `.ts` modules a file imports or re-exports from. */
function siblingImports(modulePath: string): string[] {
  const source = ts.createSourceFile(
    modulePath,
    readFileSync(modulePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const targets: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier)) continue;
    const match = /^\.\/([^/]+)\.ts$/.exec(specifier.text);
    if (match !== null) targets.push(match[1]!);
  }
  return targets;
}

/** Tarjan strongly-connected components over the sibling-import graph. */
function stronglyConnectedComponents(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let next = 0;

  const connect = (node: string): void => {
    index.set(node, next);
    low.set(node, next);
    next += 1;
    stack.push(node);
    onStack.add(node);
    for (const target of graph.get(node) ?? []) {
      if (!index.has(target)) {
        connect(target);
        low.set(node, Math.min(low.get(node)!, low.get(target)!));
      } else if (onStack.has(target)) {
        low.set(node, Math.min(low.get(node)!, index.get(target)!));
      }
    }
    if (low.get(node) === index.get(node)) {
      const component: string[] = [];
      for (;;) {
        const member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
        if (member === node) break;
      }
      components.push(component);
    }
  };

  for (const node of graph.keys()) if (!index.has(node)) connect(node);
  return components;
}

const MODULES = readdirSync(LEAF_DIR)
  .filter((name) => name.endsWith('.ts'))
  .map((name) => name.slice(0, -'.ts'.length))
  .sort();
const GRAPH = new Map(
  MODULES.map((module) => [module, siblingImports(join(LEAF_DIR, `${module}.ts`))]),
);

test('the generated-leaf sibling-import graph has no cycle touching a mount module', () => {
  expect(MODULES.length).toBeGreaterThan(1);
  const mountModules = MODULES.filter((name) => name.startsWith('mount-'));
  expect(mountModules.length).toBeGreaterThanOrEqual(8);

  const cycles = stronglyConnectedComponents(GRAPH)
    .filter((component) => component.length > 1)
    .filter((component) => component.some((name) => name.startsWith('mount-')));
  expect(cycles).toEqual([]);
});

test('the recursive entry point is the only core edge the families use', () => {
  // The recursive entry point carries the dispatcher binding and nothing else of
  // the emitter graph: importing the core or an emitter family from here would
  // re-create the family -> dispatch -> family direction as a cycle.
  const dispatchImports = GRAPH.get('mount-dispatch') ?? [];
  expect(dispatchImports).not.toContain('mount-emission');
  for (const family of [
    'mount-dom-emission',
    'mount-component-ref-emission',
    'mount-when-emission',
    'mount-list-emission',
    'mount-recipe-emission',
  ]) {
    expect(dispatchImports).not.toContain(family);
  }

  // The core imports the dispatch module (its module evaluation binds the
  // dispatcher) and every family that emits a nested node body goes through it
  // instead of importing the core.
  expect(GRAPH.get('mount-emission')).toContain('mount-dispatch');
  for (const family of ['mount-when-emission', 'mount-list-emission', 'mount-recipe-emission']) {
    expect(GRAPH.get(family)).toContain('mount-dispatch');
    expect(GRAPH.get(family)).not.toContain('mount-emission');
  }
});
