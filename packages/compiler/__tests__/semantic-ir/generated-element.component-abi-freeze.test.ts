/**
 * ADR-0186 D-8 / PR3 C5 — the component ABI v1 freeze pin.
 *
 * D-8 makes the ACCEPTED flip conditional on a contract test that pins the
 * consumer-facing surface: the four-member frozen entry, the three phase
 * signatures with their return contracts, the content-only invariant and the
 * two generation constants. This file is that test.
 *
 * Scope discipline (ADR-0186 D-1; `.codex-alpha17/team-pr3/c1-abi-metadata-spec.md`
 * §4.2): only the frozen surface is pinned. The emitted byte layout, member
 * order, the `__oe_recipeClaim_<Name>` body, generated local names and the
 * `source` string are deliberately internal and are asserted only where the
 * freeze names them (entry shape, phase arity/return contract, content-only
 * invariants).
 *
 * The behavioural half of the evidence is the independent consumer harness
 * (`tests/fixtures/abi-package/run-consumer.ts`, C2-C4 at the commit ADR-0186
 * records); this suite is the build-time shape half — no tarball, no browser,
 * no package install.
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

const FILE = '/proj/app/islands/leaf.tsx';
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

  test('the entry names the three frozen phases and no other member', () => {
    const recipe = compileLeaf();
    const entry = entryOf(recipe.code);
    expect([...entry.members].sort()).toEqual(['claim', 'mount', 'source', 'ssr']);
    expect(entry.members).not.toContain('setup');
    // Every declared phase member resolves to a declared function of that name.
    for (const phase of ['mount', 'claim', 'ssr'] as const) {
      const target = entry.targets[phase];
      expect(target, `the entry must name its ${phase} phase`).toBeDefined();
      expect(
        new RegExp(`^(?:export )?function ${target!}\\(`, 'm').test(recipe.code),
        `the entry's ${phase} target must be a declared function`,
      ).toBe(true);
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
});
