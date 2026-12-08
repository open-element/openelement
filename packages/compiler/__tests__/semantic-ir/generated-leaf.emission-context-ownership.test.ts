/**
 * S4-01 — the leaf emission's module-wide tables have ONE owner: the emission
 * itself.
 *
 * Before this guard, `semantic-ir/generated-leaf/emission-context.ts` kept the
 * static import table and the host-resolved cross-module target table in
 * MODULE-LEVEL WeakMaps keyed by component, `generateLeafModule` registered the
 * tables before emission and DELETED them again when a call passed no table
 * (the verifier-F2 leak fix). That is process-global mutable state owned by no
 * object: the correctness of a generation depended on a clear-before-set ritual
 * that only the one caller happened to perform.
 *
 * The tables now live in one `LeafEmissionContext` created per
 * `generateLeafModule` call and threaded to every emitter (`EmitState.emission`
 * or an explicit oracle parameter). This file pins the ownership structurally
 * and behaviourally:
 *
 * 1. no module-level registry declaration remains in the leaf tree (and the
 *    retired WeakMap names appear nowhere in the compiler source);
 * 2. the context type is exported by the one module and the emitter entry
 *    points take it as a parameter instead of looking a table up by component;
 * 3. the verifier-F2 behaviour still holds: a second generation of the same
 *    model with no table cannot inherit the first call's targets;
 * 4. two different tables handed to two generations stay independent (each
 *    module header names its OWN alias).
 *
 * Source-scan form modelled on the S3-10 managed-peer owner guard.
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
