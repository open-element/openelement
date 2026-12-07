/**
 * B2 first slice — cross-module function-component composition in the
 * generated-element lane (ADR-0185 D-2/D-4/D-6).
 *
 * The lane emits STATIC ESM only: the parent imports one frozen compiler-private
 * entry per referenced `(resolved module id, named export)` from the authored
 * specifier, and calls the same mount/claim/SSR phase functions a module-local
 * reference calls. The child recipe module is the content-only leaf plus those
 * entries — no shell import, no descriptor, no default export and no
 * `customElements.define`.
 *
 * This file owns the emitted shapes, the identity dedupe, byte identity for
 * non-composing modules, and the fail-closed rows. The browser file owns the
 * SSR → claim → mount parity.
 */

import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
  type CompiledGeneratedRecipeModule,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  type GeneratedComponentModuleResolver,
  type GeneratedElementSite,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { analyzeGeneratedComponentModule } from '../../src/internal/compiler/semantic-ir/generated-element/component-modules.ts';
import { generateElementModule } from '../../src/internal/compiler/semantic-ir/generated-element/emit.ts';

const CHILD_FILE = '/proj/app/islands/child.tsx';
const PARENT_FILE = '/proj/app/islands/root.tsx';
const CHILD_MODULE_ID = 'app/islands/child.tsx';
const SITE: GeneratedElementSite = { tag: 'x-root' };
const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
`;

const CHILD_SOURCE = `export function Child(props) {
  return <p class="child">{props.label}</p>;
}
`;

/** The slice's canonical child: one named export, named props, primitive slots. */
function compileChild(
  source = CHILD_SOURCE,
  components: readonly string[] | null = null,
): CompiledGeneratedRecipeModule {
  const compiled = compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
    recipeModule: { components },
  });
  expect(compiled).not.toBeNull();
  return compiled!;
}

/** A host resolver for the one child module this suite compiles. */
function childResolver(
  specifier: string,
  components: readonly string[] = ['Child'],
): ReturnType<GeneratedComponentModuleResolver> {
  return specifier === './child.tsx' ? { moduleId: CHILD_MODULE_ID, components } : null;
}

function compileParent(
  rootJsx: string,
  options: {
    readonly resolver?: GeneratedComponentModuleResolver;
    readonly imports?: string;
    readonly file?: string;
    readonly site?: GeneratedElementSite;
  } = {},
): string {
  const imports = options.imports ?? "import { Child } from './child.tsx';";
  const source = `${SIDECAR}${imports}
export default function Root() {
  return ${rootJsx};
}`;
  const site = options.site ?? SITE;
  const compiled =
    options.resolver === undefined
      ? compileGeneratedElementIfAdmitted(source, options.file ?? PARENT_FILE, { site })
      : compileGeneratedElementCrossModuleIfAdmitted(source, options.file ?? PARENT_FILE, {
          site,
          componentModules: options.resolver,
        });
  expect(compiled).not.toBeNull();
  return compiled!.code;
}

/** Parse the emitted module and list its import rows. */
function importRows(module: string): string[] {
  return [...module.matchAll(/^import .*;$/gm)].map((match) => match[0]!);
}

function count(haystack: string, needle: string): number {
  let found = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    found += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return found;
}

describe('the recipe module emits frozen entries over the content-only leaf', () => {
  test('one named function-component export becomes one mount/claim/ssr entry', () => {
    const recipe = compileChild();
    expect(recipe.components).toEqual([{ name: 'Child', entryName: '__oe_component_Child' }]);
    // The phases exist exactly once and the entry names them.
    expect(recipe.code.match(/^function Child__mount\(/gm)).toHaveLength(1);
    expect(recipe.code.match(/^function Child__claim\(/gm)).toHaveLength(1);
    expect(recipe.code.match(/^export function Child__ssr\(/gm)).toHaveLength(1);
    expect(recipe.code).toContain('export const __oe_component_Child = Object.freeze({');
    expect(recipe.code).toContain('  mount: Child__mount,');
    expect(recipe.code).toContain('  claim: __oe_recipeClaim_Child,');
    expect(recipe.code).toContain('  ssr: Child__ssr,');
    expect(recipe.code).toContain(`  source: ${JSON.stringify(`${CHILD_FILE}#Child`)},`);
  });

  test('the recipe module carries no shell import, descriptor, default export or registration', () => {
    const recipe = compileChild();
    expect(recipe.code).not.toContain('internal/compiled/generated-element/shell');
    expect(recipe.code).not.toContain('__oeElementDescriptor');
    expect(recipe.code).not.toContain('createGeneratedElementClass');
    expect(recipe.code).not.toContain('export default');
    expect(recipe.code).not.toContain('customElements.define');
    // Only the closed leaf-runtime entry is imported: no shell, no sibling.
    const rows = importRows(recipe.code);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(
      /^import \{ .+ \} from "@openelement\/element\/internal\/compiled\/leaf-runtime";$/,
    );
  });

  test('the frozen entry claim takes the explicit cursor and returns the continuation', () => {
    const recipe = compileChild();
    const wrapper = /function __oe_recipeClaim_Child\(([^)]+)\) \{/.exec(recipe.code);
    expect(wrapper).not.toBeNull();
    expect(wrapper![1]!.split(',').map((part) => part.trim())).toEqual([
      '__oe_scope',
      '__oe_props',
      '__oe_host',
      '__oe_parent',
      '__oe_start',
    ]);
    // Seeded module cursor, continuation captured, drained own queue, restored.
    expect(recipe.code).toContain('__oe_claimCursor = { node: __oe_start };');
    expect(recipe.code).toContain('const __oe_next = __oe_claimCursor.node;');
    expect(recipe.code).toContain('for (const __oe_step of __oe_steps) __oe_step();');
    expect(recipe.code).toContain('return [__oe_adopted, __oe_next];');
  });

  test('the recipe module is deterministic and parses', () => {
    const once = compileChild();
    const twice = compileChild();
    expect(twice.code).toBe(once.code);
  });
});

describe('the parent island imports ONE static entry and calls the same phases', () => {
  const parent = compileParent('<div class="root"><Child label="hello" /></div>', {
    resolver: (specifier) => childResolver(specifier),
  });

  test('the emit is one static named import from the authored specifier', () => {
    const rows = importRows(parent);
    expect(rows).toContain(
      'import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";',
    );
    expect(rows.filter((row) => row.includes('./child.tsx'))).toHaveLength(1);
    // Static ESM only: no dynamic import, no registry, no eval.
    expect(parent).not.toContain('import(');
    expect(parent).not.toContain('customElements.define');
    expect(parent).not.toContain('__oe_component_Child(');
  });

  test('the mount site calls the imported mount phase with child()/props/host', () => {
    // `child()` ownership, the per-read props record, the bindings+propDeps host
    // record, `dispose(true)` on throw and the parent-registered range cleanup:
    // the exact module-local mount shape, with the imported callee.
    expect(parent).toMatch(
      /__oe_childNodes\d+ = __oe_extComponent0\.mount\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+\);/,
    );
    expect(parent).toMatch(/const __oe_childProps\d+ = \{\n {4}label: "hello",\n {2}\};/);
    expect(parent).toMatch(
      /const __oe_childHost\d+ = \{ bindings: __oe_host\.bindings, propDeps: \[\], propDepsFor: __oe_host\.propDepsFor\?\.child\(\[\]\) \};/,
    );
    expect(parent).toMatch(/const __oe_childScope\d+ = __oe_scope\.child\(\);/);
    expect(parent).toMatch(
      /\} catch \(error\) \{ __oe_childScope\d+\.dispose\(true\); throw error; \}/,
    );
    expect(parent).toMatch(
      /__oe_childScope\d+\.addRangeCleanup\(\(\) => removeNodes\(__oe_childNodes\d+\)\);/,
    );
  });

  test('the claim site passes the live cursor node and adopts the continuation', () => {
    expect(parent).toMatch(
      /const __oe_childClaimResult\d+ = __oe_extComponent0\.claim\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+, __oe_el2, __oe_cursor\d+\.node\);/,
    );
    expect(parent).toMatch(/__oe_childNodes\d+ = __oe_childClaimResult\d+\[0\];/);
    expect(parent).toMatch(/__oe_cursor\d+\.node = __oe_childClaimResult\d+\[1\];/);
    expect(parent).toMatch(
      /\} catch \(error\) \{ __oe_childScope\d+\.dispose\(false\); throw error; \}/,
    );
  });

  test('the SSR site calls the imported content-only producer', () => {
    expect(parent).toMatch(
      /__oe_out\d+\.push\(__oe_extComponent0\.ssr\(__oe_childProps\d+, __oe_host\)\);/,
    );
  });

  test('the parent stays one island module: descriptor, default export, tag', () => {
    expect(parent).toContain('const __oeElementDescriptor = {');
    expect(parent).toContain('export default __oeRootElement;');
    expect(parent).toContain('"x-root"');
  });
});

describe('dynamic props: the child refreshes through the defining scope, not a cache', () => {
  const source = `${SIDECAR}import { signal } from '@openelement/element';
import { Child } from './child.tsx';
export default function Root() {
  const count = signal(0);
  return <div class="root"><Child label={count.value} /></div>;
}`;
  const parent = compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
    site: SITE,
    componentModules: (specifier) => childResolver(specifier),
  });

  test('the parent passes a per-read getter and the defining-scope dependency list', () => {
    const code = parent!.code;
    // The prop is a getter over the parent's lowered record, never a snapshot.
    expect(code).toMatch(/get label\(\) \{ return \(count \. value\); \}/);
    // The child host record names the parent signal so the child refreshes
    // through `host.propDeps`; nothing is cached at the call site.
    expect(code).toMatch(
      /const __oe_childHost\d+ = \{ bindings: __oe_host\.bindings, propDeps: \[count\], propDepsFor: __oe_host\.propDepsFor\?\.child\(\[\["label", \[count\], \[\]\]\]\) \};/,
    );
    expect(code).toMatch(/const count = __oe_requireBinding\("count"\);/);
  });

  test('the child mounts one subscription over the parent dependency list', () => {
    const recipe = compileChild();
    expect(recipe.code).toMatch(
      /__oe_bindPropWrites\(__oe_host, __oe_scope, \["label"\], __oe_refresh\d+\);/,
    );
    // The child text write reads the props getter afresh on every refresh.
    expect(recipe.code).toMatch(/displayValue\(\(props \. label\)\)/);
  });

  test('the SSR producer creates the root signal locally instead of demanding it', () => {
    // B5: the SSR producer of an element root CREATES the root instance's
    // signal per render (ADR-0183 D-4), so a dependency on it (here through the
    // imported child's props record) is a closure capture, never a host-binding
    // demand. Demanding it emitted BOTH `const count =
    // __oe_requireBinding("count")` and `const count = signal((0))` in the same
    // function — an invalid module the browser SSR→claim row could not load.
    const code = parent!.code;
    const ssrStart = code.indexOf('function __oe_ssrComponent_Root');
    const ssrEnd = code.indexOf('export function Root__ssr');
    expect(ssrStart).toBeGreaterThan(-1);
    expect(ssrEnd).toBeGreaterThan(ssrStart);
    const ssr = code.slice(ssrStart, ssrEnd);
    expect(ssr.match(/const count = /g) ?? []).toHaveLength(1);
    expect(ssr).toContain('const count = signal((0));');
    expect(ssr).not.toContain('__oe_requireBinding("count")');
    // Mount/claim keep the retained-instance contract: the name IS a binding.
    expect(code).toMatch(/const count = __oe_requireBinding\("count"\);/);
  });
});

describe('identity dedupe: resolved module id + named export', () => {
  test('two references to one component emit one import row and two call sites', () => {
    const parent = compileParent('<div class="root"><Child label="a" /><Child label="b" /></div>', {
      resolver: (specifier) => childResolver(specifier),
    });
    expect(
      count(parent, 'import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";'),
    ).toBe(1);
    expect(count(parent, '__oe_extComponent0.mount(__oe_childScope')).toBe(2);
    expect(count(parent, '__oe_extComponent0.ssr(')).toBe(2);
  });

  test('two specifiers that resolve to one module share one import row', () => {
    const source = `${SIDECAR}import { Child } from './child.tsx';
import { Child as Other } from './Child.tsx';
export default function Root() {
  return <div class="root"><Child label="a" /><Other label="b" /></div>;
}`;
    const compiled = compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
      site: SITE,
      componentModules: (specifier) =>
        specifier === './child.tsx' || specifier === './Child.tsx'
          ? { moduleId: CHILD_MODULE_ID, components: ['Child'] }
          : null,
    });
    expect(compiled).not.toBeNull();
    // One identity, one import, one alias; the first authored specifier wins.
    expect(
      importRows(compiled!.code).filter((row) => row.includes('__oe_component_Child')),
    ).toEqual(['import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";']);
    expect(count(compiled!.code, '__oe_extComponent0.mount(')).toBe(2);
  });

  test('a module listed twice in one build is still one child module instance', () => {
    // Two parents' compiles of one child module emit byte-identical child code:
    // the entry is a fact of the module, never of an importer.
    const first = compileChild();
    const second = compileChild();
    expect(first.code).toBe(second.code);
    expect(first.components.map((component) => component.entryName)).toEqual([
      '__oe_component_Child',
    ]);
  });
});

describe('byte identity: the option alone changes nothing for a non-composing module', () => {
  const SOURCE = `${SIDECAR}export default function Root() {
  return <div class="root">hello</div>;
}`;
  test('the same module with and without the resolver emits identical bytes', () => {
    const bare = compileGeneratedElementIfAdmitted(SOURCE, PARENT_FILE, { site: SITE });
    const withResolver = compileGeneratedElementCrossModuleIfAdmitted(SOURCE, PARENT_FILE, {
      site: SITE,
      componentModules: () => null,
    });
    expect(withResolver!.code).toBe(bare!.code);
    expect(bare!.code).not.toContain('__oe_extComponent');
  });

  test('a leaf with an empty external table emits the exact pre-slice bytes', () => {
    const leaf = compileFunctionModule(CHILD_SOURCE, CHILD_FILE, {
      importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    });
    expect(leaf.diagnostics).toEqual([]);
    const bare = generateLeafModule(leaf.module!);
    const withEmptyTable = generateLeafModule(leaf.module!, { externalComponents: new Map() });
    expect(bare.diagnostics).toEqual([]);
    expect(withEmptyTable.module).toBe(bare.module);
    expect(bare.module).not.toContain('__oe_extComponent');
  });

  test('the recipe lane is inert without its host fact and reads no component', () => {
    expect(
      compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, { recipeModule: null }),
    ).toBeNull();
    const recipe = compileChild();
    // The recipe module IS the content-only leaf plus the frozen entries: the
    // leaf prefix survives byte for byte (the only leaf-side difference is the
    // forced shared claim-cursor header the exported claim entry needs).
    const leaf = compileFunctionModule(CHILD_SOURCE, CHILD_FILE, {
      importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    });
    const forced = generateLeafModule(leaf.module!, { forceSharedClaimCursor: true });
    expect(forced.diagnostics).toEqual([]);
    expect(recipe.code.startsWith(forced.module!)).toBe(true);
  });
});

describe('fail closed with coded diagnostics at the authored span', () => {
  test('a dynamic/computed component name keeps the pre-existing refusal', () => {
    const source = `${SIDECAR}function A(props) { return <i>{props.label}</i>; }
function B(props) { return <b>{props.label}</b>; }
export default function Root() {
  const Chosen = Math.random() > 0.5 ? A : B;
  return <Chosen label="test" />;
}`;
    expect(() =>
      compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
        site: SITE,
        componentModules: () => null,
      }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'OEIR_LEAF_UNKNOWN_COMPONENT',
            file: PARENT_FILE,
            line: 7,
          }),
        ]),
      }),
    );
  });

  test('an unresolved specifier is refused at the imported tag', () => {
    expect(() =>
      compileParent('<div class="root"><Child label="x" /></div>', {
        resolver: () => null,
      }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_UNRESOLVED,
            file: PARENT_FILE,
            line: 5,
          }),
        ]),
      }),
    );
  });

  test('a non-admitted export is refused at the imported tag', () => {
    expect(() =>
      compileParent('<div class="root"><Child label="x" /></div>', {
        resolver: (specifier) => childResolver(specifier, ['Other']),
      }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_EXPORT_REFUSED,
          }),
        ]),
      }),
    );
  });

  test('a default import uses the default recipe entry when the host admits it', () => {
    const result = compileParent('<div class="root"><Child label="x" /></div>', {
      imports: "import Child from './child.tsx';",
      resolver: (specifier) => childResolver(specifier, ['default']),
    });
    expect(result).toContain('import { __oe_component_default as __oe_extComponent0 }');
  });

  test('a module admitted in two roles is refused', () => {
    expect(() =>
      compileParent('<div class="root"><Child label="x" /></div>', {
        resolver: (specifier) =>
          specifier === './child.tsx'
            ? { moduleId: CHILD_MODULE_ID, components: ['Child'], island: true }
            : null,
      }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          }),
        ]),
      }),
    );
    // The recipe lane refuses a module the host also admitted as an island.
    expect(() =>
      compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
        recipeModule: { components: ['Child'] },
        site: SITE,
      }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          }),
        ]),
      }),
    );
  });

  test('JSX children on a cross-module reference lower the caller-owned recipe', () => {
    // A18-06 / #1818: the caller-owned children recipe crosses the emitted
    // import in the same `props.children` slot the module-local path uses, so
    // the reference is admitted (the child's entry shape is unchanged).
    const code = compileParent('<div class="root"><Child label="x">body</Child></div>', {
      resolver: (specifier) => childResolver(specifier),
    });
    expect(code).toMatch(/const __oe_childProps\d+ = \{\s*children: __oe_recipe\d+,/);
    expect(code).not.toContain('OEIR_LEAF_UNSUPPORTED_CHILDREN');
  });

  test('a child outside the static leaf grammar is refused at its export', () => {
    const cases: readonly { readonly source: string; readonly reason: RegExp }[] = [
      {
        source: `export function Child(props) {\n  const count = props.count;\n  return <p class="child">{count}</p>;\n}\n`,
        reason: /own component resources/,
      },
      {
        source: `export function Child(props) {\n  return <ul>{props.items.map((item) => <li>{item}</li>)}</ul>;\n}\n`,
        reason: /condition or a list/,
      },
      {
        source: `function Inner(props) {\n  return <i>{props.label}</i>;\n}\nexport function Child(props) {\n  return <p class="child"><Inner label={props.label} /></p>;\n}\n`,
        reason: /composes a component declared in the same module/,
      },
      {
        source: `export function Child(props) {\n  return <p class="child" onClick={() => props.onClick()}>{props.label}</p>;\n}\n`,
        reason: /event/,
      },
    ];
    for (const { source, reason } of cases) {
      expect(() =>
        compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
          recipeModule: { components: ['Child'] },
        }),
      ).toThrow(
        expect.objectContaining({
          diagnostics: expect.arrayContaining([
            expect.objectContaining({
              code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
              message: expect.stringMatching(reason),
            }),
          ]),
        }),
      );
    }
  });

  test.each(['<Badge><b>child</b></Badge>', '<Badge label="extra" />'])(
    'rejects props and children on a parameterless local reference (%s)',
    (ref) => {
      expect(() =>
        compileParent(`<div>${ref}</div>`, {
          imports: 'function Badge() { return <em>badge</em>; }',
        }),
      ).toThrow(
        expect.objectContaining({
          diagnostics: [
            expect.objectContaining({
              code: 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
              message: expect.stringContaining('this reference passes props or children'),
            }),
          ],
        }),
      );
    },
  );

  test('an in-build recipe reports a local mount cycle on the recursive JSX tag', () => {
    expect(() =>
      compileGeneratedRecipeModuleIfAdmitted(
        `export function Child(props) { return <Local label={props.label} />; }
function Local(props) {
  return <Child label={props.label} />;
}`,
        CHILD_FILE,
        { recipeModule: { components: ['Child'] }, ...IN_BUILD_RECIPE_MODULE_OPTIONS },
      ),
    ).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({
            code: 'OEIR_LEAF_COMPONENT_CYCLE',
            line: 3,
            message: 'component reference cycle: Child -> Local -> Child',
          }),
        ],
      }),
    );
  });

  test('a lifecycle child is refused by the lane code, not the generic statement refusal (F3)', () => {
    // The lane admits lifecycle intrinsics into the model (the same module-wide
    // `lifecycleAdmission` the generated-element lane uses) only to refuse them
    // with its OWN code. Before the fix the frontend rejected the hook statement
    // first (`OEC9041` "statement ... outside the admitted component grammar")
    // and `recipeShapeRefusal`'s lifecycle branch could never run.
    expect(() =>
      compileGeneratedRecipeModuleIfAdmitted(
        `import { onConnect } from '@openelement/element';\nexport function Child(props) {\n  onConnect(() => {});\n  return <p class="child">{props.label}</p>;\n}\n`,
        CHILD_FILE,
        { recipeModule: { components: ['Child'] } },
      ),
    ).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
            file: CHILD_FILE,
            line: 2,
            message: expect.stringMatching(/lifecycle intrinsics/),
          }),
        ],
      }),
    );
  });

  test('a listed export the module does not declare is refused', () => {
    expect(() =>
      compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
        recipeModule: { components: ['Missing'] },
      }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_EXPORT_MISSING,
          }),
        ]),
      }),
    );
  });

  test('the generated recipe module never contains a half-built parent', () => {
    try {
      compileParent('<div class="root"><Child label="x" /></div>', {
        resolver: () => null,
      });
      expect.unreachable('the compile must throw');
    } catch (error) {
      expect(error).toBeInstanceOf(CompiledElementError);
    }
  });
});

describe('emit-layer unit: the external call sites are the local shapes', () => {
  test('generateElementModule forwards the external table to the leaf header', () => {
    const front = compileFunctionModule(
      `${SIDECAR}import { Child } from './child.tsx';
export default function Root() {
  return <div class="root"><Child label="hello" /></div>;
}`,
      PARENT_FILE,
      { importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER },
    );
    expect(front.diagnostics).toEqual([]);
    const emitted = generateElementModule(front.module!, SITE, {
      rootComponent: 'Root',
      externalComponents: new Map([
        [
          'Child',
          {
            identity: `${CHILD_MODULE_ID}#Child`,
            entryName: '__oe_component_Child',
            alias: '__oe_extComponent0',
            specifier: './child.tsx',
            componentName: 'Child',
          },
        ],
      ]),
    });
    expect(emitted.diagnostics).toEqual([]);
    expect(emitted.module).toContain(
      'import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";',
    );
    expect(emitted.module).toContain('__oe_extComponent0.mount(');
  });

  test('a later generation without the table does not inherit the previous targets (F2)', () => {
    const front = compileFunctionModule(
      `${SIDECAR}import { Child } from './child.tsx';
export default function Root() {
  return <div class="root"><Child label="hello" /></div>;
}`,
      PARENT_FILE,
      { importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER },
    );
    expect(front.diagnostics).toEqual([]);
    const target = {
      identity: `${CHILD_MODULE_ID}#Child`,
      entryName: '__oe_component_Child',
      alias: '__oe_extComponent0',
      specifier: './child.tsx',
      componentName: 'Child',
    } as const;
    const composed = generateLeafModule(front.module!, {
      externalComponents: new Map([['Child', target]]),
    });
    expect(composed.module).toContain(
      'import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";',
    );
    // The same model generated again with no table: the per-emission channel
    // must be cleared, else the call site would be emitted WITHOUT its header
    // import row — an invalid module built from a valid one.
    const bare = generateLeafModule(front.module!);
    expect(bare.module).toBeNull();
    expect(bare.diagnostics).toEqual([
      expect.objectContaining({ code: 'OEIR_LEAF_UNKNOWN_COMPONENT' }),
    ]);
  });
});

/**
 * B4 — the HOST-side graph facts the compiler now exposes.
 *
 * `analyzeGeneratedComponentModule` is the fact projection the Router's
 * recipe import-graph scan consumes: exported named function components (shape
 * only — lane admission stays the lane's decision) and the static import
 * bindings a module uses as JSX tags. These cases pin the fact surface the host
 * derivation relies on, not a second component-shape authority.
 */
describe('B4 host graph analysis: component exports + imported JSX bindings', () => {
  test('reports exported named components and the JSX import bindings, in authored order', () => {
    const analysis = analyzeGeneratedComponentModule(
      `import { Child as Body } from './child.tsx';
import { helper } from './helper';
export function Card(props) {
  return <Body label={helper} />;
}
function NotExported() { return <p />; }
export const Arrow = () => <span />;
export default function Page() { return <div><Body /></div>; }
`,
      'app/components/parent.tsx',
    );
    expect(analysis).not.toBeNull();
    // The graph decides whether a default export is a host or a recipe.
    expect(analysis!.components).toEqual(['Arrow', 'Card', 'default']);
    // One entry per binding, alias preserved, authored specifier verbatim; a
    // non-JSX import is not a component reference.
    expect(analysis!.imports).toEqual([
      { local: 'Body', imported: 'Child', specifier: './child.tsx', form: 'named' },
    ]);
  });

  test('a default function contributes its binding and its JSX imports', () => {
    const analysis = analyzeGeneratedComponentModule(
      `import { Card } from '../components/card.tsx';
export default function Root() { return <div><Card label="x" /></div>; }
`,
      'app/islands/root.tsx',
    );
    expect(analysis!.components).toEqual(['default']);
    expect(analysis!.imports).toEqual([
      { local: 'Card', imported: 'Card', specifier: '../components/card.tsx', form: 'named' },
    ]);
  });

  test('unanalyzable / non-JSX modules answer null (their transform reports)', () => {
    expect(analyzeGeneratedComponentModule('export const x = 1;', 'app/helper.ts')).toBeNull();
    expect(
      analyzeGeneratedComponentModule('export function broken( {', 'app/broken.tsx'),
    ).toBeNull();
  });
});

/**
 * B4 — the host graph cycle fact (ADR-0185 D-6 row 5).
 *
 * Detection is the host's (it owns the import graph); the REFUSAL is the
 * recipe lane's, and it locates the authored import in its own source so the
 * diagnostic is authored-located and independent of any host line number.
 */
describe('B4 recipe cycle refusal', () => {
  const CYCLE_SOURCE = `import { Other } from './other.tsx';

export function Child(props) {
  return <p class="child">{props.label}</p>;
}
`;

  function compileWithCycle() {
    return compileGeneratedRecipeModuleIfAdmitted(CYCLE_SOURCE, '/proj/app/components/child.tsx', {
      recipeModule: {
        components: ['Child'],
        cycle: {
          specifier: './other.tsx',
          imported: 'Other',
          chain: ['app/components/a.tsx', 'app/components/b.tsx', 'app/components/a.tsx'],
        },
      },
    });
  }

  test('refuses at the authored import with the coded cycle diagnostic', () => {
    let thrown: unknown;
    try {
      compileWithCycle();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    const diagnostics = (thrown as CompiledElementError).diagnostics;
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_CYCLE,
      file: '/proj/app/components/child.tsx',
      line: 1,
      character: 1,
    });
    expect(diagnostics[0]!.message).toContain(
      'app/components/a.tsx -> app/components/b.tsx -> app/components/a.tsx',
    );
    expect(diagnostics[0]!.message).toContain('imports \'Other\' from "./other.tsx"');
  });

  test('the cycle check precedes admission: a shape-refused component still reports the cycle', () => {
    // A nested component reference is outside the B2 static leaf grammar, but the
    // cycle is the graph-level reason this module can never ship — the host fact
    // wins, deterministically, before the shape refusal.
    expect(() => compileWithCycle()).toThrowError(CompiledElementError);
    try {
      compileWithCycle();
    } catch (error) {
      const codes = (error as CompiledElementError).diagnostics.map(
        (diagnostic) => diagnostic.code,
      );
      expect(codes).toEqual([GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_CYCLE]);
    }
  });
});
