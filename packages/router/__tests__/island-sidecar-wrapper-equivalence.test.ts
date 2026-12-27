/**
 * The Router scans pure TypeScript wrappers as the same static island config.
 * The pure object sidecar is canonical; the legacy `defineIslandConfig({...})`
 * call spellings stay readable for compatibility.
 */
import ts from 'typescript';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/element';
import { readIslandConfig } from '../src/vite/internal/ssg/island-scanner.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');

/** The authored prologue every probe module carries (imports are inert to the scan). */
const PROLOGUE =
  `import { defineIslandConfig } from '@openelement/router';\n` +
  `import type { IslandConfig } from '@openelement/router';\n`;

function moduleOf(call: string): string {
  return `${PROLOGUE}export const openElement = ${call};\n`;
}

/** A pure-object sidecar module: no runtime import is needed for the sidecar. */
const OBJECT_PROLOGUE = `import type { IslandConfig } from '@openelement/router';\n`;

function objectModuleOf(initializer: string): string {
  return `${OBJECT_PROLOGUE}export const openElement = ${initializer};\n`;
}

// Canonical pure object sidecar spellings: no helper call, only wrappers.
const OBJECT_SPELLINGS: ReadonlyArray<readonly [label: string, initializer: string]> = [
  ['bare object', `{ root: 'shadow' }`],
  ['parentheses around the object', `({ root: 'shadow' })`],
  ['as const on the object', `{ root: 'shadow' } as const`],
  ['satisfies IslandConfig on the object', `{ root: 'shadow' } satisfies IslandConfig`],
  ['parenthesized satisfies IslandConfig', `({ root: 'shadow' } satisfies IslandConfig)`],
  ['as const on a field inside the object', `{ root: 'shadow' as const }`],
  ['non-null assertion on the object', `({ root: 'shadow' })!`],
  ['non-null assertion on a field inside the object', `{ root: 'shadow'! }`],
  ['as const with a non-null assertion', `({ root: 'shadow' } as const)!`],
];

test('pure object sidecar wrappers read as the same island config', () => {
  for (const [label, initializer] of OBJECT_SPELLINGS) {
    expect(readIslandConfig(objectModuleOf(initializer)), label).toEqual({ root: 'shadow' });
  }
});

test('pure object sidecar wrappers preserve every config field', () => {
  const body =
    `{ root: 'shadow', ssr: false, dsd: true, hydrate: 'idle', delegatesFocus: true, ` +
    `formAssociated: true, tag: 'open-object-probe', styles: ['./probe.css'], ` +
    `properties: { count: { reflect: true, attribute: 'count', default: 0 } } }`;
  const initializers = [
    body,
    `(${body})`,
    `(${body} as const)`,
    `(${body} satisfies IslandConfig)`,
    `(${body.replace(`root: 'shadow'`, `root: 'shadow' as const`)})`,
    `(${body})!`,
    `(${body.replace("root: 'shadow'", "root: 'shadow'!")})`,
  ];
  const expected = {
    root: 'shadow',
    ssr: false,
    dsd: true,
    hydrate: 'idle',
    delegatesFocus: true,
    formAssociated: true,
    tag: 'open-object-probe',
    styles: ['./probe.css'],
    properties: {
      count: { attribute: 'count', attributeExplicit: true, reflect: true, default: 0 },
    },
  };
  for (const initializer of initializers) {
    expect(readIslandConfig(objectModuleOf(initializer)), initializer).toEqual(expected);
  }
});

// Each spelling has the same runtime value and must typecheck.
const CONFIG_SPELLINGS: ReadonlyArray<readonly [label: string, call: string]> = [
  ['bare defineIslandConfig({ root })', `defineIslandConfig({ root: 'shadow' })`],
  ['parentheses around the whole call', `(defineIslandConfig({ root: 'shadow' }))`],
  ['parentheses around the object argument', `defineIslandConfig(({ root: 'shadow' }))`],
  ['as const on the object argument', `defineIslandConfig({ root: 'shadow' } as const)`],
  [
    'satisfies IslandConfig on the object argument',
    `defineIslandConfig({ root: 'shadow' } satisfies IslandConfig)`,
  ],
  ['as const on a field inside the object', `defineIslandConfig({ root: 'shadow' as const })`],
  [
    'satisfies IslandConfig on the whole call',
    `defineIslandConfig({ root: 'shadow' }) satisfies IslandConfig`,
  ],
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

test('pure TypeScript wrappers read as the same island config', () => {
  for (const [label, call] of CONFIG_SPELLINGS) {
    expect(readIslandConfig(moduleOf(call)), label).toEqual({ root: 'shadow' });
  }
});

test('pure TypeScript wrappers preserve every config field', () => {
  const body =
    `{ root: 'shadow', ssr: false, dsd: true, hydrate: 'idle', delegatesFocus: true, ` +
    `formAssociated: true, tag: 'open-wrapper-probe', styles: ['./probe.css'], ` +
    `properties: { count: { reflect: true, attribute: 'count', default: 0 } } }`;
  const calls = [
    `defineIslandConfig(${body})`,
    `(defineIslandConfig(${body}))`,
    `defineIslandConfig((${body}))`,
    `defineIslandConfig(${body} as const)`,
    `defineIslandConfig(${body} satisfies IslandConfig)`,
    // The field-level `as const` replaces the bare `root` value inside the body.
    `defineIslandConfig(${body.replace(`root: 'shadow'`, `root: 'shadow' as const`)})`,
    `defineIslandConfig(${body}) satisfies IslandConfig`,
    `defineIslandConfig(${body})!`,
    `defineIslandConfig(${body}!)`,
    `defineIslandConfig(${body.replace("root: 'shadow'", "root: 'shadow'!")})`,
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

/** The pure-syntactic wrappers the reader is allowed to strip, as call builders. */
const WRAPPER_POSITIONS: ReadonlyArray<readonly [label: string, wrap: (inner: string) => string]> =
  [
    ['bare', (inner) => inner],
    ['call in parentheses', (inner) => `(${inner})`],
    [
      'argument in parentheses',
      (inner) => inner.replace('defineIslandConfig(', 'defineIslandConfig((').replace(/\)$/, '))'),
    ],
    ['argument as const', (inner) => inner.replace(/\)$/, ' as const)')],
    [
      'argument satisfies IslandConfig',
      (inner) => inner.replace(/\)$/, ' satisfies IslandConfig)'),
    ],
    ['call satisfies IslandConfig', (inner) => `${inner} satisfies IslandConfig`],
    ['call non-null assertion', (inner) => `${inner}!`],
    ['argument non-null assertion', (inner) => inner.replace(/\)$/, '!)')],
  ];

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

// ── Negative control 1: a dynamic call (callee is not a bare identifier) ──────

test('a dynamic call keeps its refusal through every pure wrapper', () => {
  const dynamicCallees = [
    `makeIslandConfig({ root: 'shadow' })`,
    `factory.defineIslandConfig({ root: 'shadow' })`,
    `(defineIslandConfig as Helper)({ root: 'shadow' })`,
  ];
  for (const dynamic of dynamicCallees) {
    for (const [label, wrap] of WRAPPER_POSITIONS) {
      const error = refusalOf(moduleOf(wrap(dynamic)));
      expect(error, `${dynamic} — ${label}`).not.toBeNull();
      expect(error!.code, `${dynamic} — ${label}`).toBe('ISLAND_METADATA_ERROR');
      expect(error!.message, `${dynamic} — ${label}`).toContain(
        'openElement export must be a static object literal (or call the legacy defineIslandConfig(...))',
      );
    }
  }
});

// ── Negative control 2: a chained operation on the call result ───────────────

test('a chained operation on the call result keeps its refusal', () => {
  const chained = [
    `defineIslandConfig({ root: 'shadow' }).root`,
    `defineIslandConfig({ root: 'shadow' })['root']`,
    `(defineIslandConfig({ root: 'shadow' }) as const).root`,
    `defineIslandConfig({ root: 'shadow' }).tags`,
    `defineIslandConfig({ root: 'shadow' })!.root`,
  ];
  for (const call of chained) {
    const error = refusalOf(moduleOf(call));
    expect(error, call).not.toBeNull();
    expect(error!.code, call).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, call).toContain(
      'defineIslandConfig() argument must be one static object literal',
    );
  }
});

// ── Negative control 3: a duplicate key in the config object ─────────────────

test('a duplicate config key keeps its refusal through every pure wrapper', () => {
  const duplicated = `defineIslandConfig({ root: 'shadow', root: 'light' })`;
  for (const [label, wrap] of WRAPPER_POSITIONS) {
    const error = refusalOf(moduleOf(wrap(duplicated)));
    expect(error, label).not.toBeNull();
    expect(error!.code, label).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, label).toContain('duplicate metadata key "root"');
  }
});

// ── Negative control 4: an illegal value for a field ─────────────────────────

test('an illegal field value keeps its refusal through every pure wrapper', () => {
  const illegal = `defineIslandConfig({ root: 'shadow-closed' })`;
  for (const [label, wrap] of WRAPPER_POSITIONS) {
    const error = refusalOf(moduleOf(wrap(illegal)));
    expect(error, label).not.toBeNull();
    expect(error!.code, label).toBe('ISLAND_METADATA_ERROR');
    // The refusal quotes the offending authored value, so it points at the source.
    expect(error!.message, label).toContain(
      'openElement.root has unsupported value "shadow-closed"',
    );
  }
  const fieldAssertion = refusalOf(moduleOf(`defineIslandConfig({ root: 'shadow-closed'! })`));
  expect(fieldAssertion?.code).toBe('ISLAND_METADATA_ERROR');
  expect(fieldAssertion?.message).toContain(
    'openElement.root has unsupported value "shadow-closed"',
  );
});

test('a dynamic field value keeps its refusal and quotes the authored expression', () => {
  const cases: ReadonlyArray<readonly [source: string, authored: string]> = [
    [moduleOf(`defineIslandConfig({ root: configuredRoot })`), 'configuredRoot'],
    [moduleOf(`defineIslandConfig({ root: getRoot() as const })`), 'getRoot()'],
    [moduleOf(`defineIslandConfig({ root: configuredRoot! })`), 'configuredRoot'],
    [moduleOf(`defineIslandConfig({ root: getRoot()! })`), 'getRoot()'],
    [moduleOf(`defineIslandConfig({ root: (configuredRoot) })`), 'configuredRoot'],
    [
      moduleOf(`defineIslandConfig({ root: configuredRoot } satisfies IslandConfig)`),
      'configuredRoot',
    ],
  ];
  for (const [source, authored] of cases) {
    const error = refusalOf(source);
    expect(error, source).not.toBeNull();
    expect(error!.code, source).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, source).toContain('openElement.root must be a static literal');
    expect(error!.message, source).toContain(`got dynamic value "${authored}"`);
  }
});

test('a non-literal argument keeps its refusal through every pure wrapper', () => {
  const nonLiteral = `defineIslandConfig(config)`;
  for (const [label, wrap] of WRAPPER_POSITIONS) {
    const error = refusalOf(moduleOf(wrap(nonLiteral)));
    expect(error, label).not.toBeNull();
    expect(error!.code, label).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, label).toContain(
      'defineIslandConfig() argument must be a static object literal',
    );
  }
});

/**
 * The spellings must pass a strict typecheck against the Router
 * `defineIslandConfig` / `IslandConfig` declarations, in a virtual probe module
 * that never touches the filesystem.
 */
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

test('pure object spellings pass a strict TypeScript check against IslandConfig', () => {
  const declarations = `import type { IslandConfig } from '../src/authoring.ts';\n`;
  const probes = OBJECT_SPELLINGS.map(
    ([label, initializer], index) =>
      `export const openElement${index} = ${initializer}; // ${label}\n`,
  );
  expect(strictTypecheck(declarations + probes.join(''))).toEqual([]);
});
