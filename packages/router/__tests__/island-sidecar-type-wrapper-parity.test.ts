/**
 * The router's own type-wrapper rule is narrower than the canonical one.
 *
 * `island-sidecar-literal.ts` strips exactly three wrapper node kinds —
 * parentheses, `as T` and `satisfies T`. The canonical runtime-identity unwrap
 * (`scope-resolution-contract.ts` `unwrapExpression`, which the compiler lane's
 * sidecar locator and every value reader use) strips FIVE: it also strips the
 * non-null assertion `x!` and the angle-bracket type assertion `<T>x`.
 *
 * `x!` cannot change a runtime value — it only removes `null | undefined` from
 * the static type — so it is the same class of pure syntactic wrapper as
 * `as const`. A sidecar spelled with it is read as a sidecar by the compiler
 * lane and refused as "dynamic" by the router's static scan, which is the
 * two-readers-disagree drift class: the island compiles, the transform admits
 * it, and it is invisible to every discovery pass.
 *
 * `readIslandConfig` is asserted through its existing surface only: no new
 * exported helper and no new public entry point is required by this file.
 */
import ts from 'typescript';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/element';
import { readIslandConfig } from '../src/vite/internal/ssg/island-scanner.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');

const PROLOGUE =
  `import { defineIslandConfig } from '@openelement/router';\n` +
  `import type { IslandConfig } from '@openelement/router';\n`;

function moduleOf(call: string): string {
  return `${PROLOGUE}export const openElement = ${call};\n`;
}

/**
 * The remaining pure-syntactic wrappings. Each one evaluates to exactly the
 * bare `defineIslandConfig({ root: 'shadow' })` at runtime, and each one is
 * stripped by the canonical `unwrapExpression`.
 */
const REMAINING_WRAPPERS: ReadonlyArray<readonly [label: string, call: string]> = [
  ['non-null assertion on the whole call', `defineIslandConfig({ root: 'shadow' })!`],
  ['non-null assertion on the object argument', `defineIslandConfig({ root: 'shadow' }!)`],
  ['non-null assertion on a field inside the object', `defineIslandConfig({ root: 'shadow'! })`],
  [
    'non-null assertion combined with parentheses around the whole call',
    `(defineIslandConfig({ root: 'shadow' }))!`,
  ],
  [
    'non-null assertion combined with as const on the object argument',
    `defineIslandConfig({ root: 'shadow' } as const)!`,
  ],
];

test('the remaining pure type wrappers read as the same effective config', () => {
  for (const [label, call] of REMAINING_WRAPPERS) {
    expect(readIslandConfig(moduleOf(call)), label).toEqual({ root: 'shadow' });
  }
});

test('the remaining pure type wrappers keep every other read field equivalent', () => {
  const body =
    `{ root: 'shadow', ssr: false, dsd: true, hydrate: 'idle', delegatesFocus: true, ` +
    `formAssociated: true, tag: 'open-wrapper-probe', styles: ['./probe.css'], ` +
    `properties: { count: { reflect: true, attribute: 'count', default: 0 } } }`;
  const calls = [
    `defineIslandConfig(${body})!`,
    `defineIslandConfig(${body}!)`,
    `defineIslandConfig(${body.replace(`root: 'shadow'`, `root: 'shadow'!`)})`,
  ];
  const expected = {
    root: 'shadow',
    ssr: false,
    dsd: true,
    hydrate: 'idle',
    delegatesFocus: true,
    formAssociated: true,
    tag: 'open-wrapper-probe',
    styles: ['./probe.css'],
    properties: {
      count: { attribute: 'count', attributeExplicit: true, reflect: true, default: 0 },
    },
  };
  for (const call of calls) {
    expect(readIslandConfig(moduleOf(call)), call).toEqual(expected);
  }
});

/** Run `readIslandConfig` and return the refusal, or null when it was accepted. */
function refusalOf(source: string): OpenElementError | null {
  try {
    readIslandConfig(source);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(OpenElementError);
    return error as OpenElementError;
  }
}

test('a non-null assertion never turns an unprovable value into an accepted one', () => {
  const cases: ReadonlyArray<readonly [source: string, fragment: string]> = [
    [
      moduleOf(`defineIslandConfig(config!)`),
      'defineIslandConfig() argument must be a static object literal',
    ],
    [
      moduleOf(`defineIslandConfig({ root: configuredRoot! })`),
      'openElement.root must be a static literal',
    ],
    [
      moduleOf(`defineIslandConfig({ root: getRoot()! })`),
      'openElement.root must be a static literal',
    ],
    [
      moduleOf(`defineIslandConfig({ root: 'shadow', root: 'light' }!)`),
      'duplicate metadata key "root"',
    ],
    [
      moduleOf(`defineIslandConfig({ root: 'shadow-closed'! })`),
      'openElement.root has unsupported value "shadow-closed"',
    ],
    [
      moduleOf(`makeIslandConfig({ root: 'shadow' })!`),
      'openElement export must call defineIslandConfig(...)',
    ],
    [
      moduleOf(`defineIslandConfig({ root: 'shadow' })!.root`),
      'defineIslandConfig() argument must be one static object literal',
    ],
  ];
  for (const [source, fragment] of cases) {
    const error = refusalOf(source);
    expect(error, source).not.toBeNull();
    expect(error!.code, source).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, source).toContain(fragment);
  }
});

// ── Strict TypeScript: the remaining wrappers must typecheck ─────────────────

function strictTypecheck(probeSource: string): string[] {
  const probePath = join(REPO_ROOT, 'packages', 'router', '__tests__', 'wrapper-probe.tsx');
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@openelement/element',
    types: ['node'],
  };
  const base = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (fileName) => fileName === probePath || base.fileExists(fileName),
    readFile: (fileName) => (fileName === probePath ? probeSource : base.readFile(fileName)),
    getSourceFile: (fileName, languageVersion, onError, shouldCreateNewSourceFile) =>
      fileName === probePath
        ? ts.createSourceFile(fileName, probeSource, languageVersion, true, ts.ScriptKind.TSX)
        : base.getSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile),
  };
  const program = ts.createProgram([probePath], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
}

test('the remaining pure type wrappers pass a strict TypeScript check', () => {
  const declarations =
    `import { defineIslandConfig } from '../src/authoring.ts';\n` +
    `import type { IslandConfig } from '../src/authoring.ts';\n`;
  for (const [label, call] of REMAINING_WRAPPERS) {
    const diagnostics = strictTypecheck(`${declarations}export const openElement = ${call};\n`);
    expect(diagnostics, label).toEqual([]);
  }
});
