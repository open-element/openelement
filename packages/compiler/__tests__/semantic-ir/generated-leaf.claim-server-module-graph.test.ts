/**
 * The claim/SSR emitter split's module graph must stay acyclic.
 *
 * The L1 split extracted the claim walk families (`claim-condition.ts`,
 * `claim-list.ts`, `claim-composition.ts`) and the SSR element case
 * (`server-element.ts`) out of the hubs that dispatch to them. The walk and the
 * families are mutually recursive by construction — a handler claims/renders a
 * nested body by calling the walk back — and the first cut expressed that
 * recursion as imports: three two-node cycles around `claim-walk.ts` and one
 * around `server-walk.ts`. They were safe as written (hoisted function
 * declarations only), but unguarded: one edit turning an imported helper into a
 * `const`/class, or any module-evaluation-time reference, would make them a
 * TDZ/initialisation hazard with no test to stop it.
 *
 * The recursion is now dependency-injected (see `claim-walk-contract.ts` and
 * `server-walk-contract.ts`): the entry modules (`claim-emission.ts`,
 * `server-producer.ts`) assemble the handler table and bind the one recursive
 * walk, the hubs receive the table as a parameter, and the families receive the
 * bound walk as a parameter.
 *
 * This test parses the modules' own imports and fails if ANY cycle in the
 * generated-leaf module graph touches a `claim-` or `server-` module — a cycle
 * introduced through a non-prefixed helper counts too, because the graph is
 * built over the whole directory. It also pins the structural facts that make
 * the DAG hold: the hubs import no family, no family imports a hub, the
 * contracts import neither side, and the entries wire both sides.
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

test('the generated-leaf sibling-import graph has no cycle touching a claim or server hub', () => {
  expect(MODULES.length).toBeGreaterThan(1);
  const hubModules = MODULES.filter(
    (name) => name.startsWith('claim-') || name.startsWith('server-'),
  );
  expect(hubModules.length).toBeGreaterThanOrEqual(12);

  const cycles = stronglyConnectedComponents(GRAPH)
    .filter((component) => component.length > 1)
    .filter((component) =>
      component.some((name) => name.startsWith('claim-') || name.startsWith('server-')),
    );
  expect(cycles).toEqual([]);
});

test('the recursion is injected: hubs import no family and families import no hub', () => {
  const claimHubs = ['claim-walk'];
  const claimFamilies = ['claim-condition', 'claim-list', 'claim-composition'];
  const claimContracts = ['claim-walk-contract'];

  // The walk dispatches through the injected handler table only.
  for (const hub of claimHubs) {
    for (const family of [...claimFamilies, 'claim-emission']) {
      expect(GRAPH.get(hub)).not.toContain(family);
    }
    expect(GRAPH.get(hub)).toContain('claim-walk-contract');
  }
  // The families claim nested children through the injected walk only.
  for (const family of claimFamilies) {
    expect(GRAPH.get(family)).not.toContain('claim-walk');
    expect(GRAPH.get(family)).toContain('claim-walk-contract');
  }
  // The contract is the abstraction both sides depend on; it imports neither.
  for (const contract of claimContracts) {
    for (const module of [...claimHubs, ...claimFamilies, 'claim-emission']) {
      expect(GRAPH.get(contract)).not.toContain(module);
    }
  }
  // The entry is the ONE module that knows both sides and wires them.
  expect(GRAPH.get('claim-emission')).toContain('claim-walk');
  expect(GRAPH.get('claim-emission')).toContain('claim-walk-contract');
  for (const family of claimFamilies) {
    expect(GRAPH.get('claim-emission')).toContain(family);
  }

  const serverHub = 'server-walk';
  const serverFamily = 'server-element';
  const serverContract = 'server-walk-contract';

  // The walk delegates the element case through the injected handlers only.
  expect(GRAPH.get(serverHub)).not.toContain(serverFamily);
  expect(GRAPH.get(serverHub)).not.toContain('server-producer');
  expect(GRAPH.get(serverHub)).toContain(serverContract);
  // The element case renders children through the injected walk only.
  expect(GRAPH.get(serverFamily)).not.toContain(serverHub);
  expect(GRAPH.get(serverFamily)).toContain(serverContract);
  // The contract imports neither side.
  expect(GRAPH.get(serverContract)).not.toContain(serverHub);
  expect(GRAPH.get(serverContract)).not.toContain(serverFamily);
  expect(GRAPH.get(serverContract)).not.toContain('server-producer');
  // The producer is the ONE module that knows both sides and wires them.
  expect(GRAPH.get('server-producer')).toContain(serverHub);
  expect(GRAPH.get('server-producer')).toContain(serverFamily);
  expect(GRAPH.get('server-producer')).toContain(serverContract);
});
