/**
 * ADR-0186 (PR3 C2) / spec 05 — the component-package validator: exact schema/ABI
 * matching, runtime compatibility range matching, phase-set freeze and the
 * artifact witness.
 *
 * Each rejection row mutates exactly one fact of an otherwise-green document and
 * asserts the SPECIFIC code token (ADR-0186 §3.5), so a row cannot pass because
 * some unrelated check fired. The green control is the first test: if it fails,
 * every red row below is meaningless.
 */

import { describe, expect, test } from 'vitest';
import type { ComponentManifest, ComponentManifestComponent } from '@openelement/protocol/manifest';
import {
  COMPONENT_ABI_DIAGNOSTIC,
  componentManifestRows,
  readComponentManifest,
  validateComponentPackage,
  witnessComponentEntry,
} from '../../src/internal/compiler/semantic-ir/generated-element/component-package.ts';

/**
 * The emitted recipe entry shape (PR2 `recipe-module.ts:450-458`): an exported
 * `const` bound to the frozen four-member entry. The phase functions are
 * module-scope declarations, which the hardened witness resolves statically.
 */
const PHASE_DECLARATIONS = `function Leaf__mount() {}
function __oe_recipeClaim_Leaf() {}
export function Leaf__ssr() {}
`;
const FROZEN_ENTRY = `export const __oe_component_Leaf = Object.freeze({
  mount: Leaf__mount,
  claim: __oe_recipeClaim_Leaf,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
});
`;
const LEAF_MODULE = `${PHASE_DECLARATIONS}${FROZEN_ENTRY}`;

/** The canonical module with only its entry replaced (the declarations stay). */
function withEntry(entry: string): string {
  return `${PHASE_DECLARATIONS}${entry}`;
}

const MODULE = '@acme/leaf-kit/leaf';
const PACKAGE = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';
const RUNTIME_VERSION = '1.0.0-alpha.16';

function leafRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    module: MODULE,
    export: 'Leaf',
    entry: '__oe_component_Leaf',
    phases: ['mount', 'claim', 'ssr'],
    source: 'src/leaf.tsx#Leaf',
    styles: ['./styles/leaf.css'],
    classCandidates: ['leaf'],
    ...overrides,
  };
}

function leafManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    abiVersion: 1,
    packageName: PACKAGE,
    packageVersion: PACKAGE_VERSION,
    runtime: { package: '@openelement/element', version: RUNTIME_VERSION },
    components: [leafRow()],
    ...overrides,
  };
}

function validate(
  manifest: unknown,
  options: {
    readonly moduleSpecifier?: string;
    readonly moduleText?: string;
    readonly packageName?: string;
    readonly packageVersion?: string;
    readonly runtimeVersion?: string;
  } = {},
): ReturnType<typeof validateComponentPackage> {
  return validateComponentPackage({
    manifest,
    moduleSpecifier: options.moduleSpecifier ?? MODULE,
    moduleText: options.moduleText ?? LEAF_MODULE,
    packageName: options.packageName ?? PACKAGE,
    packageVersion: options.packageVersion ?? PACKAGE_VERSION,
    runtimeVersion: options.runtimeVersion ?? RUNTIME_VERSION,
    runtimeRoot: '/consumer/node_modules/@openelement/element',
  });
}

/** The one coded token a rejected call raised. */
function rejection(manifest: unknown, options: Parameters<typeof validate>[1] = {}): string {
  try {
    validate(manifest, options);
  } catch (error) {
    const diagnostics = (error as { diagnostics?: ReadonlyArray<{ code: string }> }).diagnostics;
    const codes = (diagnostics ?? []).map((diagnostic) => diagnostic.code);
    expect(codes, 'each rejection is exactly one coded diagnostic').toHaveLength(1);
    return codes[0]!;
  }
  throw new Error('the validator was expected to reject, but it accepted the document');
}

describe('component-package validator: green control', () => {
  test('a v1 document that matches the installed package, runtime and artifact is accepted', () => {
    const rows = validate(leafManifest());
    expect(rows.map((row) => `${row.module}#${row.export}`)).toEqual([`${MODULE}#Leaf`]);
    const manifest = readComponentManifest(leafManifest(), {
      packageName: PACKAGE,
      packageVersion: PACKAGE_VERSION,
      runtimeVersion: RUNTIME_VERSION,
    });
    expect(manifest.abiVersion).toBe(1);
    expect(componentManifestRows(manifest, MODULE).map((row) => row.entry)).toEqual([
      '__oe_component_Leaf',
    ]);
  });

  test('rows for another module are empty (the host then keeps the existing unresolved refusal)', () => {
    const manifest = readComponentManifest(leafManifest(), {
      packageName: PACKAGE,
      packageVersion: PACKAGE_VERSION,
      runtimeVersion: RUNTIME_VERSION,
    });
    expect(componentManifestRows(manifest, '@acme/leaf-kit/other')).toEqual([]);
    // A module the manifest does not declare leaves the witness with nothing to
    // prove, so the one-call validator answers [] instead of inventing a row.
    expect(validate(leafManifest(), { moduleSpecifier: '@acme/leaf-kit/other' })).toEqual([]);
  });

  test('unknown optional fields are ignored (compatible additive evolution)', () => {
    expect(
      validate(
        leafManifest({ futureField: { nested: true }, components: [leafRow({ future: 1 })] }),
      ),
    ).toHaveLength(1);
  });
});

describe('component-package validator: exact schema/ABI and runtime range policy', () => {
  test('schemaVersion 2 is SCHEMA_UNSUPPORTED', () => {
    expect(rejection(leafManifest({ schemaVersion: 2 }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.SCHEMA_UNSUPPORTED,
    );
  });

  test('schemaVersion diagnostics name the public element package, never the private compiler', () => {
    let thrown: unknown;
    try {
      validate(leafManifest({ schemaVersion: 2 }));
    } catch (error) {
      thrown = error;
    }
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    expect(message).toContain('@openelement/element');
    expect(message).not.toContain('@openelement/compiler');
  });

  test('a non-integer schemaVersion is MANIFEST_INVALID (unreadable, not unsupported)', () => {
    expect(rejection(leafManifest({ schemaVersion: '1' }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
  });

  test('abiVersion 2 is ABI_UNSUPPORTED', () => {
    expect(rejection(leafManifest({ abiVersion: 2 }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ABI_UNSUPPORTED,
    );
  });

  test('a consumer prerelease older than the compiled version is RUNTIME_MISMATCH', () => {
    // Compiled against alpha.16 → range >=1.0.0-alpha.16 <1.0.0; consumer alpha.15 < alpha.16.
    expect(rejection(leafManifest(), { runtimeVersion: '1.0.0-alpha.15' })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
    );
  });

  test('a consumer prerelease later on the same line (alpha.17) is accepted (spec 05 range)', () => {
    expect(() => validate(leafManifest(), { runtimeVersion: '1.0.0-alpha.17' })).not.toThrow();
  });

  test('beta.3-compiled manifest accepts beta.3, beta.4 and beta.10 consumers and rejects out-of-range ones', () => {
    const betaManifest = leafManifest({
      runtime: { package: '@openelement/element', version: '1.0.0-beta.3' },
    });
    for (const accepted of ['1.0.0-beta.3', '1.0.0-beta.4', '1.0.0-beta.10']) {
      expect(() => validate(betaManifest, { runtimeVersion: accepted }), accepted).not.toThrow();
    }
    for (const refused of ['1.0.0-beta.2', '1.0.0-alpha.20', '1.0.0', '1.0.1-beta.1', '0.9.0']) {
      expect(rejection(betaManifest, { runtimeVersion: refused }), refused).toBe(
        COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      );
    }
  });

  test('a RUNTIME_MISMATCH message states the expected range, consumer version and remedy', () => {
    const betaManifest = leafManifest({
      runtime: { package: '@openelement/element', version: '1.0.0-beta.3' },
    });
    try {
      validate(betaManifest, { runtimeVersion: '1.0.0' });
      throw new Error('expected RUNTIME_MISMATCH, but validation succeeded');
    } catch (error) {
      const diagnostics = (
        error as { diagnostics?: ReadonlyArray<{ code: string; message: string }> }
      ).diagnostics;
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics![0]!.code).toBe(COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH);
      const message = diagnostics![0]!.message;
      expect(message).toContain('>=1.0.0-beta.3 <1.0.0');
      expect(message).toContain('1.0.0-beta.3');
      expect(message).toContain('@openelement/element@1.0.0');
      expect(message).toContain('Install an @openelement/element version within range');
      expect(message).toContain('rebuild the package against');
    }
  });

  test('an invalid (non-semver) manifest runtime.version fails closed with RUNTIME_MISMATCH', () => {
    for (const invalidVersion of ['not-a-version', 'workspace:*', '1.0', '1.0.0-beta.01']) {
      const manifest = leafManifest({
        runtime: { package: '@openelement/element', version: invalidVersion },
      });
      expect(rejection(manifest), invalidVersion).toBe(COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH);
    }
  });

  test('stable runtime ranges accept same-major (or 0.x minor) versions and refuse breaking lines', () => {
    const stable = (version: string): Record<string, unknown> =>
      leafManifest({ runtime: { package: '@openelement/element', version } });
    for (const accepted of ['1.2.3', '1.2.4', '1.9.0']) {
      expect(() => validate(stable('1.2.3'), { runtimeVersion: accepted })).not.toThrow();
    }
    for (const refused of ['1.2.2', '2.0.0']) {
      expect(rejection(stable('1.2.3'), { runtimeVersion: refused })).toBe(
        COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      );
    }
    expect(() => validate(stable('0.2.1'), { runtimeVersion: '0.2.9' })).not.toThrow();
    for (const refused of ['0.2.0', '0.3.0']) {
      expect(rejection(stable('0.2.1'), { runtimeVersion: refused })).toBe(
        COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      );
    }
  });

  test('a forked runtime package name is RUNTIME_MISMATCH', () => {
    const manifest = leafManifest({
      runtime: { package: '@acme/element', version: RUNTIME_VERSION },
    });
    expect(rejection(manifest)).toBe(COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH);
  });

  test('a manifest generated for another package identity is MANIFEST_INVALID', () => {
    expect(rejection(leafManifest(), { packageName: '@acme/other-kit' })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
    expect(rejection(leafManifest(), { packageVersion: '2.0.0' })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
  });
});

describe('component-package validator: ABI v1 phase set', () => {
  test('a missing claim phase is PHASE_UNSUPPORTED', () => {
    expect(rejection(leafManifest({ components: [leafRow({ phases: ['mount', 'ssr'] })] }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.PHASE_UNSUPPORTED,
    );
  });

  test('an unknown setup phase is PHASE_UNSUPPORTED (not additive)', () => {
    expect(
      rejection(
        leafManifest({ components: [leafRow({ phases: ['mount', 'claim', 'ssr', 'setup'] })] }),
      ),
    ).toBe(COMPONENT_ABI_DIAGNOSTIC.PHASE_UNSUPPORTED);
  });

  test('a reordered phase list is PHASE_UNSUPPORTED (the frozen order is declared)', () => {
    expect(
      rejection(leafManifest({ components: [leafRow({ phases: ['claim', 'mount', 'ssr'] })] })),
    ).toBe(COMPONENT_ABI_DIAGNOSTIC.PHASE_UNSUPPORTED);
  });

  test('an empty phase list is MANIFEST_INVALID (malformed, not a generation choice)', () => {
    expect(rejection(leafManifest({ components: [leafRow({ phases: [] })] }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
  });
});

describe('component-package validator: artifact witness', () => {
  test('an entry name the module does not export is ENTRY_MISSING', () => {
    expect(
      rejection(leafManifest({ components: [leafRow({ entry: '__oe_component_Other' })] })),
    ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING);
  });

  test('a declared phase the entry object does not expose is ENTRY_MISSING', () => {
    const withoutSsr = LEAF_MODULE.replace('  ssr: Leaf__ssr,\n', '');
    expect(rejection(leafManifest(), { moduleText: withoutSsr })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
    );
  });

  test('an unexported entry binding is not witnessed (export modifier required)', () => {
    const unexported = LEAF_MODULE.replace('export const', 'const');
    expect(rejection(leafManifest(), { moduleText: unexported })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
    );
  });

  test('a non-object entry initializer cannot be witnessed', () => {
    const reference = 'export const __oe_component_Leaf = LeafEntry;\n';
    expect(rejection(leafManifest(), { moduleText: reference })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
    );
  });

  test('witnessComponentEntry is callable on its own and passes on the frozen shape', () => {
    const row = {
      module: MODULE,
      export: 'Leaf',
      entry: '__oe_component_Leaf',
      phases: ['mount', 'claim', 'ssr'],
    } as const;
    expect(() => witnessComponentEntry(LEAF_MODULE, MODULE, row)).not.toThrow();
  });
});

describe('component-package validator: frozen ABI entry witness', () => {
  test('a plain object literal without Object.freeze is ENTRY_SHAPE', () => {
    const entry = `export const __oe_component_Leaf = {
  mount: Leaf__mount,
  claim: __oe_recipeClaim_Leaf,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
};
`;
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('frozen entries with literal phase values are ENTRY_SHAPE (the auditor case)', () => {
    const numbers = FROZEN_ENTRY.replace('mount: Leaf__mount', 'mount: 0')
      .replace('claim: __oe_recipeClaim_Leaf', 'claim: 0')
      .replace('ssr: Leaf__ssr', 'ssr: 0');
    expect(rejection(leafManifest(), { moduleText: withEntry(numbers) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
    const strings = FROZEN_ENTRY.replace('mount: Leaf__mount', 'mount: "Leaf__mount"');
    expect(rejection(leafManifest(), { moduleText: withEntry(strings) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('a phase identifier with no module-scope function declaration is ENTRY_SHAPE', () => {
    const entry = FROZEN_ENTRY.replace('mount: Leaf__mount', 'mount: Leaf__unknown');
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('a phase target bound to a non-function value is ENTRY_SHAPE', () => {
    const declarations = `const Leaf__mount = 0;\nfunction __oe_recipeClaim_Leaf() {}\nexport function Leaf__ssr() {}\n`;
    expect(rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('an extra setup member is ENTRY_SHAPE (the phase set is not additive)', () => {
    const entry = FROZEN_ENTRY.replace('  source:', '  setup: Leaf__setup,\n  source:');
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('a duplicate phase member is ENTRY_SHAPE', () => {
    const entry = FROZEN_ENTRY.replace(
      '  mount: Leaf__mount,\n',
      '  mount: Leaf__mount,\n  mount: Leaf__mount,\n',
    );
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('an exported let entry binding is ENTRY_SHAPE (the frozen entry is a const)', () => {
    const entry = FROZEN_ENTRY.replace('export const', 'export let');
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('Object.freeze of a non-literal reference stays ENTRY_MISSING', () => {
    const entry = 'export const __oe_component_Leaf = Object.freeze(LeafEntry);\n';
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
    );
  });

  test('a missing source label is ENTRY_SHAPE', () => {
    const entry = FROZEN_ENTRY.replace('  source: "src/leaf.tsx#Leaf",\n', '');
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('a non-literal source label is ENTRY_SHAPE', () => {
    const entry = FROZEN_ENTRY.replace('source: "src/leaf.tsx#Leaf"', 'source: LEAF_SOURCE');
    expect(rejection(leafManifest(), { moduleText: withEntry(entry) })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('arrow and function-expression phase bindings are callable-looking and accepted', () => {
    const declarations = `const Leaf__mount = () => {};
const __oe_recipeClaim_Leaf = function () {};
export function Leaf__ssr() {}
`;
    expect(() =>
      validate(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
    ).not.toThrow();
  });

  test('a property-access phase target is unresolved and ENTRY_SHAPE', () => {
    // B1 R2-B1-F7: a property access used to be skipped, so `mount: phases.mount`
    // was accepted even when `phases.mount` is not a function. The frozen
    // emitter emits bare identifiers only, so the witness now fails closed.
    const declarations = `const phases = { mount: 0 };\n${PHASE_DECLARATIONS}`;
    const entry = FROZEN_ENTRY.replace('mount: Leaf__mount', 'mount: phases.mount');
    expect(rejection(leafManifest(), { moduleText: `${declarations}${entry}` })).toBe(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    );
  });

  test('module text that shadows the intrinsic Object is ENTRY_SHAPE', () => {
    // B1 R2-B1-F5: `Object.freeze` was matched syntactically, so a shadowing
    // module-scope binding accepted an entry that is not frozen at runtime.
    for (const declaration of [
      'const Object = { freeze: (value) => value };',
      'var Object = { freeze: (value) => value };',
      'function Object() {}',
      'class Object {}',
    ]) {
      const declarations = `${declaration}\n${PHASE_DECLARATIONS}`;
      expect(
        rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
        declaration,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE);
    }
  });

  test('module text that reassigns Object.freeze is ENTRY_SHAPE', () => {
    for (const mutation of [
      'Object.freeze = (value) => value;',
      'Object["freeze"] = (value) => value;',
      '(Object.freeze) = (value) => value;',
      '({ x: Object.freeze } = { x: (value) => value });',
    ]) {
      const declarations = `${mutation}\n${PHASE_DECLARATIONS}`;
      expect(
        rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
        mutation,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE);
    }
  });

  test('mutable phase bindings are ENTRY_SHAPE (only a const can prove callability)', () => {
    for (const declaration of ['let Leaf__mount = () => {};', 'var Leaf__mount = () => {};']) {
      const declarations = `${declaration}\nfunction __oe_recipeClaim_Leaf() {}\nexport function Leaf__ssr() {}\n`;
      expect(
        rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
        declaration,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE);
    }
  });

  test('a phase target the module text reassigns is ENTRY_SHAPE', () => {
    // B1 R2-B1-F6: function declarations are mutable bindings, so a later
    // assignment (direct or destructured) can make the frozen member non-callable.
    for (const mutation of [
      'Leaf__mount = 0;',
      'Leaf__mount += 1;',
      'Leaf__mount++;',
      '[Leaf__mount] = [0];',
      '({ Leaf__mount } = { Leaf__mount: 0 });',
    ]) {
      const declarations = `function Leaf__mount() {}\n${mutation}\nfunction __oe_recipeClaim_Leaf() {}\nexport function Leaf__ssr() {}\n`;
      expect(
        rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
        mutation,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE);
    }
  });

  test('a non-declaration for…of/for…in head that writes a phase target is ENTRY_SHAPE', () => {
    // Closure F2: an assignment is not the only way to write a binding. The
    // assignment form of a loop head (`for (target of …)` / `for (target in …)`)
    // writes the target on every iteration, including through a destructuring
    // pattern, so it can replace the phase function the frozen entry captured.
    for (const mutation of [
      'for (Leaf__mount of []) {}',
      'for (Leaf__mount in {}) {}',
      'for ([Leaf__mount] of []) {}',
      'for ([, Leaf__mount] of []) {}',
      'for ({ a: Leaf__mount } of []) {}',
    ]) {
      const declarations = `function Leaf__mount() {}\n${mutation}\nfunction __oe_recipeClaim_Leaf() {}\nexport function Leaf__ssr() {}\n`;
      expect(
        rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
        mutation,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE);
    }
  });

  test('a non-declaration loop head that writes the frozen wrapper is ENTRY_SHAPE', () => {
    // Closure F2: the same assignment form can write `Object`/`Object.freeze`,
    // so a loop head must not slip past the wrapper guard either.
    for (const mutation of [
      'for (Object of []) {}',
      'for (Object.freeze of []) {}',
      'for (Object["freeze"] in {}) {}',
      'for ({ freeze: Object.freeze } of []) {}',
    ]) {
      const declarations = `${mutation}\n${PHASE_DECLARATIONS}`;
      expect(
        rejection(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
        mutation,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE);
    }
  });

  test('loop declarations and loop writes to non-target bindings still pass', () => {
    // The assignment form is only refused when it can reach a phase target or
    // the wrapper: normal loop declarations and writes to leaf-local or other
    // module-scope bindings are not this witness's concern.
    const declarations = `function Leaf__mount() {
  for (const node of []) { node; }
  for (const key in {}) { key; }
  for (let index = 0; index < 1; index += 1) { index; }
  let state = 0;
  for (state of [1]) {}
  for (state in { a: 1 }) {}
  return Object.assign({}, { state });
}
function __oe_recipeClaim_Leaf() {}
export function Leaf__ssr() {}
let counter = 0;
for (counter of [1, 2]) {}
for (counter in { a: 1 }) {}
for (const Leaf__mount of []) { Leaf__mount; }
`;
    expect(() =>
      validate(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
    ).not.toThrow();
  });

  test('leaf code assignments and Object calls unrelated to the witness still pass', () => {
    const declarations = `function Leaf__mount() {
  let state = 0;
  state = 1;
  return Object.assign({}, { state });
}
function __oe_recipeClaim_Leaf() {}
export function Leaf__ssr() {}
`;
    // A write to some other expression, and a call through Object, do not weaken
    // the wrapper or a phase target: the witness only refuses writes that can.
    expect(() =>
      validate(leafManifest(), { moduleText: `${declarations}${FROZEN_ENTRY}` }),
    ).not.toThrow();
  });
});

describe('component-package validator: malformed documents', () => {
  test('a duplicate module#export row is MANIFEST_INVALID', () => {
    expect(rejection(leafManifest({ components: [leafRow(), leafRow()] }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
  });

  test('a non-package-relative or non-css style specifier is MANIFEST_INVALID', () => {
    for (const style of ['styles/leaf.css', './leaf.ts', './../escape.css', './leaf.scss']) {
      expect(
        rejection(leafManifest({ components: [leafRow({ styles: [style] })] })),
        `style ${style}`,
      ).toBe(COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID);
    }
  });

  test('missing required fields are MANIFEST_INVALID', () => {
    expect(rejection(leafManifest({ components: undefined }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
    expect(rejection(leafManifest({ runtime: undefined }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
    expect(rejection(leafManifest({ components: [leafRow({ entry: undefined })] }))).toBe(
      COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    );
    expect(rejection([])).toBe(COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID);
  });
});

/**
 * A compile-time check that the rejected-document helper is not hiding a
 * widened contract: the typed manifest the validator returns is the protocol
 * document shape (not an ad-hoc local interface).
 */
test('the accepted document is the protocol ComponentManifest shape', () => {
  const manifest: ComponentManifest = readComponentManifest(leafManifest(), {
    packageName: PACKAGE,
    packageVersion: PACKAGE_VERSION,
    runtimeVersion: RUNTIME_VERSION,
  });
  const first: ComponentManifestComponent = manifest.components[0]!;
  expect(first.export).toBe('Leaf');
});
