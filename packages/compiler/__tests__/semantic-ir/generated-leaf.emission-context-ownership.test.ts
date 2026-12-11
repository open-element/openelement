/**
 * Each emission owns its component target tables. Independent and subsequent
 * generations must not see targets registered by another emission.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';

const LEAF_SRC = new URL(
  '../../src/internal/compiler/semantic-ir/generated-leaf/',
  import.meta.url,
);
const COMPILER_SRC = new URL('../../src/', import.meta.url);

function readLeaf(name: string): string {
  return readFileSync(new URL(name, LEAF_SRC), 'utf8');
}

/** Every `.ts` file under a source directory (recursive, sorted). */
function sourceFiles(directory: URL, prefix = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...sourceFiles(new URL(`${entry.name}/`, directory), relative));
    } else if (entry.name.endsWith('.ts')) {
      files.push(relative);
    }
  }
  return files.sort();
}

/** Module-level mutable table declaration shapes (not type/interface fields). */
const MODULE_LEVEL_REGISTRY =
  /^(?:export\s+)?(?:const|let|var)\s+\w+\s*(?::[^=]+)?=\s*new\s+(?:WeakMap|WeakSet)\b/m;

const SIDECAR = `const openElement = defineIslandConfig({ tag: 'x-leaf', root: 'shadow', hydrate: 'none', ssr: true });
`;

function parentModel() {
  const front = compileFunctionModule(
    `${SIDECAR}import { Child } from './child.tsx';
export default function Root() {
  return <div class="root"><Child label="hello" /></div>;
}`,
    'app/components/parent.tsx',
    { importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER },
  );
  expect(front.diagnostics).toEqual([]);
  return front.module!;
}

function target(alias: string) {
  return {
    identity: 'child-module#Child',
    entryName: '__oe_component_Child',
    alias,
    specifier: './child.tsx',
    componentName: 'Child',
  } as const;
}

describe('S4-01: the per-emission tables are owned by the emission object', () => {
  test('no module-level WeakMap registry remains anywhere in the leaf tree', () => {
    const owners = sourceFiles(LEAF_SRC).filter((file) =>
      MODULE_LEVEL_REGISTRY.test(readLeaf(file)),
    );
    expect(owners).toEqual([]);

    // The two retired registry symbols cannot re-appear under a new owner: the
    // ONLY table declarations are the per-emission context's fields.
    const retired = [
      /\bimportContexts\b/,
      /\bexternalComponentContexts\b/,
      /\bimportContextOf\b/,
      /\bexternalComponentContextOf\b/,
    ];
    const offenders: string[] = [];
    for (const file of sourceFiles(COMPILER_SRC)) {
      const text = readFileSync(new URL(file, COMPILER_SRC), 'utf8');
      if (retired.some((pattern) => pattern.test(text))) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  test('the context type has ONE declaration module and the entry points receive it', () => {
    // One owner: the type is declared in emission-context.ts and every other
    // module imports it from there (`type` import or the emission re-export).
    const declaring = sourceFiles(LEAF_SRC).filter((file) =>
      /export interface LeafEmissionContext\b/.test(readLeaf(file)),
    );
    expect(declaring).toEqual(['emission-context.ts']);

    // The emitters that used to look a table up by component now name the
    // context as an explicit parameter or read `state.emission`.
    const emission = readLeaf('component-emission.ts');
    expect(emission).toContain('emission: LeafEmissionContext,');
    expect(emission).toContain('emission.externalComponents?.byName');
    expect(readLeaf('claim-emission.ts')).toContain('emission: LeafEmissionContext,');
    expect(readLeaf('emission-state.ts')).toContain('readonly emission: LeafEmissionContext;');
    expect(readLeaf('generate.ts')).toContain('const emission: LeafEmissionContext = {');

    // Registering a cross-module use is a method on THAT context, never on a
    // component-keyed global: one definition, taking the context first.
    const helper = readLeaf('emission-context.ts');
    expect(helper).toContain(
      'export function registerExternalComponentUse(\n  emission: LeafEmissionContext,',
    );
    expect(helper).toContain(
      'export function externalComponentOf(\n  emission: LeafEmissionContext,',
    );
  });

  test('a later generation without the table does not inherit the previous targets (F2)', () => {
    const model = parentModel();
    const composed = generateLeafModule(model, {
      externalComponents: new Map([['Child', target('__oe_extComponent0')]]),
    });
    expect(composed.diagnostics).toEqual([]);
    expect(composed.module).toContain(
      'import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";',
    );
    const bare = generateLeafModule(model);
    expect(bare.module).toBeNull();
    expect(bare.diagnostics).toEqual([
      expect.objectContaining({ code: 'OEIR_LEAF_UNKNOWN_COMPONENT' }),
    ]);
  });

  test('two generations with different tables stay independent', () => {
    const model = parentModel();
    const first = generateLeafModule(model, {
      externalComponents: new Map([['Child', target('__oe_extComponent0')]]),
    });
    const second = generateLeafModule(model, {
      externalComponents: new Map([['Child', target('__oe_extComponent1')]]),
    });
    expect(first.diagnostics).toEqual([]);
    expect(second.diagnostics).toEqual([]);
    expect(first.module).toContain('as __oe_extComponent0 } from "./child.tsx";');
    expect(first.module).not.toContain('__oe_extComponent1');
    expect(second.module).toContain('as __oe_extComponent1 } from "./child.tsx";');
    expect(second.module).not.toContain('__oe_extComponent0');
    expect(first.module).not.toBe(second.module);
  });
});
