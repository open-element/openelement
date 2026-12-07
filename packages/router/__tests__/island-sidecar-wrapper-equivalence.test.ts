/**
 * Island sidecar wrapper equivalence — the SEVEN spellings must read as ONE config.
 *
 * The sidecar `export const openElement = defineIslandConfig({ root: 'shadow' })`
 * is read STATICALLY (the island module is never executed). Six ordinary
 * TypeScript spellings of the same call — parentheses around the call,
 * parentheses around the object argument, `as const` on the object, `satisfies
 * IslandConfig` on the object, `as const` on a field, `satisfies IslandConfig`
 * on the whole call — cannot change what the module evaluates to, so all seven
 * must produce the SAME effective island config.
 *
 * The unwrap is deliberately limited to PURE syntactic wrapping: a dynamic
 * call, a chained operation on the call result, a duplicate key and an illegal
 * field value must KEEP their accurate, source-pointing refusal. Those are
 * pinned here as negative controls so a future widening of the unwrap cannot
 * silently turn an unprovable sidecar into an accepted one.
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

/** The authored prologue every probe module carries (imports are inert to the scan). */
const PROLOGUE =
  `import { defineIslandConfig } from '@openelement/router';\n` +
  `import type { IslandConfig } from '@openelement/router';\n`;

function moduleOf(call: string): string {
  return `${PROLOGUE}export const openElement = ${call};\n`;
}

/**
 * The seven spellings. `root: 'shadow'` is the spec's probe config; each entry
 * is a PURE syntactic wrapper that cannot change a runtime value.
 */
const SEVEN_SPELLINGS: ReadonlyArray<readonly [label: string, call: string]> = [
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
];

test('the seven island-config spellings read as ONE effective config', () => {
  for (const [label, call] of SEVEN_SPELLINGS) {
    expect(readIslandConfig(moduleOf(call)), label).toEqual({ root: 'shadow' });
  }
});

test('the seven spellings stay equivalent over a config that uses every read field', () => {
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
        'openElement export must call defineIslandConfig(...)',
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
});

test('a dynamic field value keeps its refusal and quotes the authored expression', () => {
  const cases: ReadonlyArray<readonly [source: string, authored: string]> = [
    [moduleOf(`defineIslandConfig({ root: configuredRoot })`), 'configuredRoot'],
    [moduleOf(`defineIslandConfig({ root: getRoot() as const })`), 'getRoot()'],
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

// ── Strict TypeScript: all seven spellings must typecheck ────────────────────

/**
 * A fix that only works when TypeScript is bypassed is not a fix. Every one of
 * the seven spellings must pass a STRICT typecheck against the real published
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

test('all seven spellings pass a strict TypeScript check against the real declarations', () => {
  const declarations =
    `import { defineIslandConfig } from '../src/authoring.ts';\n` +
    `import type { IslandConfig } from '../src/authoring.ts';\n`;
  for (const [label, call] of SEVEN_SPELLINGS) {
    const diagnostics = strictTypecheck(`${declarations}export const openElement = ${call};\n`);
    expect(diagnostics, label).toEqual([]);
  }
});
