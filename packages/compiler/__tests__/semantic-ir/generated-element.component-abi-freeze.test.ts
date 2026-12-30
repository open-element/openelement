/**
 * Pin the four exported component entry members, the version and their phase
 * signatures at the consumer boundary in ADR-0186.
 */

import { describe, expect, test } from 'vitest';
import {
  COMPONENT_ABI_VERSION,
  COMPONENT_MANIFEST_SCHEMA_VERSION,
  type ComponentManifest,
} from '@openelement/protocol/manifest';
import {
  COMPONENT_ABI_DIAGNOSTIC,
  readComponentManifest,
  validateComponentPackage,
} from '../../src/internal/compiler/semantic-ir/generated-element/component-package.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  type CompiledGeneratedRecipeModule,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';

const FILE = '/proj/app/components/leaf.tsx';
const MODULE = '@acme/leaf-kit/leaf';
const PACKAGE = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';
const RUNTIME_VERSION = '1.0.0-alpha.16';
const LEAF_SOURCE = `export function Leaf(props) {
  return <p class="leaf">{props.label}</p>;
}
`;

/** The host facts the validator compares the document and runtime against. */
function packageFacts(): {
  readonly packageName: string;
  readonly packageVersion: string;
  readonly runtimeVersion: string;
  readonly runtimeRoot: string;
} {
  return {
    packageName: PACKAGE,
    packageVersion: PACKAGE_VERSION,
    runtimeVersion: RUNTIME_VERSION,
    runtimeRoot: '/consumer/node_modules/@openelement/element',
  };
}

/** Compile the canonical one-leaf recipe module through the shipped emitter. */
function compileLeaf(): CompiledGeneratedRecipeModule {
  const compiled = compileGeneratedRecipeModuleIfAdmitted(LEAF_SOURCE, FILE, {
    recipeModule: { components: ['Leaf'] },
  });
  expect(compiled).not.toBeNull();
  return compiled!;
}

interface EntryShape {
  /** The exported frozen entry name (`__oe_component_<Name>`). */
  readonly entryName: string;
  /** `Object.freeze` was applied to the entry object. */
  readonly frozen: boolean;
  /** Entry member names, sorted so emitted order (internal) is not pinned. */
  readonly members: readonly string[];
  /** Member name → the emitted identifier/expression it names. */
  readonly targets: Readonly<Record<string, string>>;
  /** The diagnostic-only `source` label value. */
  readonly source: string;
}

/** Parse the one emitted frozen entry literal out of the recipe module. */
function entryOf(code: string): EntryShape {
  const match =
    /^export const (__oe_component_[A-Za-z0-9_]+) = Object\.freeze\(\{\n([\s\S]*?)\n\}\);$/m.exec(
      code,
    );
  if (match === null) throw new Error('the emitted module carries no frozen entry literal');
  const entryName = match[1]!;
  const rows = match[2]!.split('\n').map((line) => line.trim());
  const targets: Record<string, string> = {};
  for (const row of rows) {
    const separator = row.indexOf(':');
    if (separator <= 0) throw new Error(`the emitted entry carries an unreadable member: ${row}`);
    targets[row.slice(0, separator).trim()] = row
      .slice(separator + 1)
      .trim()
      .replace(/,$/, '');
  }
  const sourceTarget = targets.source;
  if (sourceTarget === undefined) throw new Error('the emitted entry carries no source member');
  const source = JSON.parse(sourceTarget) as string;
  return { entryName, frozen: true, members: Object.keys(targets).sort(), targets, source };
}

/** The output arity of one emitted phase function. */
function arityOf(code: string, name: string): number {
  const declaration = new RegExp(`^(?:export )?function ${name}\\(([^)]*)\\)`, 'm').exec(code);
  if (declaration === null) throw new Error(`the emitted module declares no ${name} phase`);
  const parameters = declaration[1]!.trim();
  return parameters === '' ? 0 : parameters.split(',').length;
}

/** The body of one emitted phase function (the closing brace starts a line). */
function bodyOf(code: string, name: string): string {
  const match = new RegExp(
    `^(?:export )?function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`,
    'm',
  ).exec(code);
  if (match === null) throw new Error(`the emitted module declares no ${name} phase`);
  return match[1]!;
}

/** The generation boundary: the one coded diagnostic a rejected document raises. */
function rejectionCode(value: unknown): string {
  try {
    readComponentManifest(value, packageFacts());
  } catch (error) {
    const codes = (
      (error as { diagnostics?: ReadonlyArray<{ code: string }> }).diagnostics ?? []
    ).map((diagnostic) => diagnostic.code);
    expect(codes, 'each rejection is exactly one coded diagnostic').toHaveLength(1);
    return codes[0]!;
  }
  throw new Error('the validator was expected to reject the document, but it accepted it');
}

/** One v1 component row, built from facts the emitter returned. */
function leafRow(recipe: CompiledGeneratedRecipeModule): ComponentManifest['components'][number] {
  return {
    module: MODULE,
    export: 'Leaf',
    entry: recipe.components[0]!.entryName,
    phases: ['mount', 'claim', 'ssr'],
    source: `${FILE}#Leaf`,
    styles: ['./styles/leaf.css'],
    classCandidates: ['leaf'],
  };
}

/** The v1 document a package build stamps from compiler return values. */
function leafManifest(recipe: CompiledGeneratedRecipeModule): ComponentManifest {
  return {
    schemaVersion: COMPONENT_MANIFEST_SCHEMA_VERSION,
    abiVersion: COMPONENT_ABI_VERSION,
    packageName: PACKAGE,
    packageVersion: PACKAGE_VERSION,
    runtime: { package: '@openelement/element', version: RUNTIME_VERSION },
    components: [leafRow(recipe)],
  };
}

describe('component ABI v1 freeze pin (ADR-0186 D-8)', () => {
  test('the generation constants are pinned exact values', () => {
    // A bump here is a deliberate new generation: it must edit this pin, the
    // protocol constants and ADR-0186 together (ADR-0186 D-6).
    expect({
      componentManifestSchemaVersion: COMPONENT_MANIFEST_SCHEMA_VERSION,
      componentAbiVersion: COMPONENT_ABI_VERSION,
    }).toMatchInlineSnapshot(`
      {
        "componentAbiVersion": 1,
        "componentManifestSchemaVersion": 1,
      }
    `);
  });

  test('the emitted entry is exactly the four-member frozen object', () => {
    const recipe = compileLeaf();
    const entry = entryOf(recipe.code);
    expect(recipe.components).toEqual([{ name: 'Leaf', entryName: entry.entryName }]);
    expect(entry.members).toEqual(['claim', 'mount', 'source', 'ssr']);
    // The `source` string is a diagnostic label, not part of the frozen ABI: it
    // must name the module and export for readable errors, but its format is
    // internal and may change within a generation (see ADR-0186 D-1).
    expect(entry.source).toContain('#Leaf');
    expect({
      entryName: entry.entryName,
      frozen: entry.frozen,
      members: entry.members,
      sourceNamesExport: entry.source.endsWith('#Leaf'),
    }).toMatchInlineSnapshot(`
      {
        "entryName": "__oe_component_Leaf",
        "frozen": true,
        "members": [
          "claim",
          "mount",
          "source",
          "ssr",
        ],
        "sourceNamesExport": true,
      }
    `);
  });

  test('the three phase signatures and their return contracts are pinned', () => {
    const recipe = compileLeaf();
    const entry = entryOf(recipe.code);
    const claimBody = bodyOf(recipe.code, entry.targets.claim!);
    expect({
      mountArity: arityOf(recipe.code, entry.targets.mount!),
      claimArity: arityOf(recipe.code, entry.targets.claim!),
      ssrArity: arityOf(recipe.code, entry.targets.ssr!),
      // `claim(...) -> [adoptedNodes, continuationNode]` (ADR-0186 D-4).
      claimReturnsAdoptedNodesAndContinuation: /return \[[^,\n]+, [^,\n]+\];/.test(claimBody),
      // A throwing claim restores its own cursor/activation state first.
      claimRestoresStateOnThrow: /catch \(error\) \{[\s\S]*?throw error;/.test(claimBody),
    }).toMatchInlineSnapshot(`
      {
        "claimArity": 5,
        "claimRestoresStateOnThrow": true,
        "claimReturnsAdoptedNodesAndContinuation": true,
        "mountArity": 3,
        "ssrArity": 2,
      }
    `);
  });

  test.each([
    {
      feature: 'plain',
      source: LEAF_SOURCE,
      options: { recipeModule: { components: ['Leaf'] } },
    },
    {
      feature: 'children',
      source: 'export function Leaf(props) { return <p>{props.children}</p>; }',
      options: {
        recipeModule: { components: ['Leaf'], children: ['Leaf'] },
        crossModuleChildren: true,
      },
    },
    {
      feature: 'own state',
      source: `import { signal } from '@openelement/element';
export function Leaf(props) {
  const count = signal(2);
  return <p>{count.value}{props.label}</p>;
}`,
      options: { recipeModule: { components: ['Leaf'] }, ownState: true },
    },
  ])('the $feature entry keeps only the frozen phases and source label', ({ source, options }) => {
    const recipe = compileGeneratedRecipeModuleIfAdmitted(source, FILE, options);
    expect(recipe).not.toBeNull();
    const entry = entryOf(recipe!.code);
    expect(entry.members).toEqual(['claim', 'mount', 'source', 'ssr']);
    for (const phase of ['mount', 'claim', 'ssr'] as const) {
      const target = entry.targets[phase]!;
      expect(arityOf(recipe!.code, target), phase).toBe({ mount: 3, claim: 5, ssr: 2 }[phase]);
    }
  });

  test('the content-only invariants hold on the emitted module', () => {
    const recipe = compileLeaf();
    const imports = [...recipe.code.matchAll(/^import .*;$/gm)].map((match) => match[0]!);
    expect(imports).toHaveLength(1);
    // The closed leaf-runtime subpath is the module's only import: no shell, no
    // sibling recipe, no runtime registry (ADR-0186 D-4).
    expect(imports[0]).toMatch(
      /^import \{ .+ \} from "@openelement\/element\/internal\/compiled\/leaf-runtime";$/,
    );
    const ssrBody = bodyOf(recipe.code, entryOf(recipe.code).targets.ssr!);
    expect({
      shellImport: /generated-element\/shell/.test(recipe.code),
      elementDescriptor: /__oeElementDescriptor/.test(recipe.code),
      customElementRegistration: /customElements\.define/.test(recipe.code),
      defaultExport: /^export default/m.test(recipe.code),
      ssrReadsTheDom: /document\./.test(ssrBody),
      ssrEmitsHostShellBytes: /<\/?(?:template|link|oe-island)\b|shadowrootmode/.test(ssrBody),
    }).toMatchInlineSnapshot(`
      {
        "customElementRegistration": false,
        "defaultExport": false,
        "elementDescriptor": false,
        "shellImport": false,
        "ssrEmitsHostShellBytes": false,
        "ssrReadsTheDom": false,
      }
    `);
  });

  test('the document shape is pinned and the constants are the generation boundary', () => {
    const recipe = compileLeaf();
    const manifest = leafManifest(recipe);
    expect({
      documentKeys: Object.keys(manifest).sort(),
      runtimeKeys: Object.keys(manifest.runtime).sort(),
      componentKeys: Object.keys(manifest.components[0]!).sort(),
      phases: manifest.components[0]!.phases,
    }).toMatchInlineSnapshot(`
      {
        "componentKeys": [
          "classCandidates",
          "entry",
          "export",
          "module",
          "phases",
          "source",
          "styles",
        ],
        "documentKeys": [
          "abiVersion",
          "components",
          "packageName",
          "packageVersion",
          "runtime",
          "schemaVersion",
        ],
        "phases": [
          "mount",
          "claim",
          "ssr",
        ],
        "runtimeKeys": [
          "package",
          "version",
        ],
      }
    `);

    // The emitted bytes validate against a document stamped with the constants:
    // the schema/ABI values the package build writes are the ones the consumer
    // host accepts (a stale emitter/consumer pair fails closed).
    const rows = validateComponentPackage({
      manifest,
      moduleSpecifier: MODULE,
      moduleText: recipe.code,
      ...packageFacts(),
    });
    expect(rows.map((row) => `${row.module}#${row.export}`)).toEqual([`${MODULE}#Leaf`]);

    // The next generation of either number is rejected with its own code.
    expect(
      rejectionCode({ ...manifest, schemaVersion: COMPONENT_MANIFEST_SCHEMA_VERSION + 1 }),
    ).toBe(COMPONENT_ABI_DIAGNOSTIC.SCHEMA_UNSUPPORTED);
    expect(rejectionCode({ ...manifest, abiVersion: COMPONENT_ABI_VERSION + 1 })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ABI_UNSUPPORTED,
    );
    // Growing the phase set is a new ABI generation, not an additive field.
    expect(
      rejectionCode({
        ...manifest,
        components: [{ ...leafRow(recipe), phases: ['mount', 'claim', 'ssr', 'setup'] }],
      }),
    ).toBe(COMPONENT_ABI_DIAGNOSTIC.PHASE_UNSUPPORTED);
  });

  test('runtime range admits later beta prereleases and refuses out-of-range consumers on real bytes', () => {
    const recipe = compileLeaf();
    const manifest: ComponentManifest = {
      ...leafManifest(recipe),
      runtime: { package: '@openelement/element', version: '1.0.0-beta.3' },
    };
    for (const runtimeVersion of ['1.0.0-beta.3', '1.0.0-beta.4', '1.0.0-beta.10']) {
      const rows = validateComponentPackage({
        manifest,
        moduleSpecifier: MODULE,
        moduleText: recipe.code,
        ...packageFacts(),
        runtimeVersion,
      });
      expect(rows.map((row) => row.export)).toEqual(['Leaf']);
    }
    for (const runtimeVersion of ['1.0.0-beta.2', '1.0.0-alpha.20', '1.0.0', '1.0.1-beta.1']) {
      let code: string | undefined;
      try {
        validateComponentPackage({
          manifest,
          moduleSpecifier: MODULE,
          moduleText: recipe.code,
          ...packageFacts(),
          runtimeVersion,
        });
      } catch (error) {
        code = (error as { diagnostics?: Array<{ code: string }> }).diagnostics?.[0]?.code;
      }
      expect(code, runtimeVersion).toBe(COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH);
    }
  });

  test('helper and HTML marker contracts stay strict alongside ABI and runtime range', () => {
    const recipe = compileLeaf();
    // Runtime helper set: recipe bytes import helpers from the closed
    // `@openelement/element/internal/compiled/leaf-runtime` helper entry.
    expect(recipe.code).toContain('from "@openelement/element/internal/compiled/leaf-runtime"');
    expect(recipe.code).toContain('assertTextSlotMarker');
    // HTML marker protocol: SSR pushes `<!--` + `markerText(textSlotMarker(...))` + `-->`
    // comment markers that the claim phase asserts via `assertTextSlotMarker`.
    const ssrBody = bodyOf(recipe.code, entryOf(recipe.code).targets.ssr!);
    const mountBody = bodyOf(recipe.code, 'Leaf__mount');
    const claimBody = bodyOf(recipe.code, 'Leaf__claim');
    expect(ssrBody).toContain('"<!--", markerText(textSlotMarker(0)), "-->"');
    expect(ssrBody).toContain('"<!--", markerText(textSlotMarker(0, true)), "-->"');
    expect(mountBody).toContain('emitComment(textSlotMarker(0))');
    expect(mountBody).toContain('emitComment(textSlotMarker(0, true))');
    expect(claimBody).toContain('assertTextSlotMarker(');

    // Helper target check (`witnessComponentEntry`): a frozen entry whose mount
    // phase names a non-helper (non-module-scope-function) binding is refused.
    const brokenHelper = recipe.code.replace('mount: Leaf__mount,', 'mount: displayValue,');
    expect(validateRejectionCode(brokenHelper, leafManifest(recipe))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );

    // Phase/marker member check: an entry missing its `ssr` member is refused.
    const missingSsr = recipe.code.replace(/ {2}ssr: [^\n]+\n/, '');
    expect(validateRejectionCode(missingSsr, leafManifest(recipe))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
    );
  });
});

function validateRejectionCode(moduleText: string, manifest: ComponentManifest): string {
  try {
    validateComponentPackage({
      manifest,
      moduleSpecifier: MODULE,
      moduleText,
      ...packageFacts(),
    });
  } catch (error) {
    const codes = (
      (error as { diagnostics?: ReadonlyArray<{ code: string }> }).diagnostics ?? []
    ).map((diagnostic) => diagnostic.code);
    expect(codes).toHaveLength(1);
    return codes[0]!;
  }
  throw new Error('expected validateComponentPackage to reject the mutated module, but it passed');
}
