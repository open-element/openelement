/**
 * The Router scans pure TypeScript wrappers as the same static island config.
 * The pure object sidecar is the only accepted spelling; the removed legacy
 * config-helper call is refused with explicit migration guidance.
 */
import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/element';
import { readIslandConfig } from '../src/vite/internal/ssg/island-scanner.ts';

/** The authored prologue every probe module carries (imports are inert to the scan). */
const PROLOGUE = `import type { IslandConfig } from '@openelement/router';\n`;

function moduleOf(initializer: string): string {
  return `${PROLOGUE}export const openElement = ${initializer};\n`;
}

// Canonical pure object sidecar spellings: no helper call is involved.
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
    expect(readIslandConfig(moduleOf(initializer)), label).toEqual({ root: 'shadow' });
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
    expect(readIslandConfig(moduleOf(initializer)), initializer).toEqual(expected);
  }
});

/** The legacy call forms the removed compatibility layer used to accept. */
const LEGACY_CALL_SPELLINGS: ReadonlyArray<readonly [label: string, initializer: string]> = [
  ['bare call', `defineIslandConfig({ root: 'shadow' })`],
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

test('every removed legacy call spelling is refused with migration guidance', () => {
  for (const [label, initializer] of LEGACY_CALL_SPELLINGS) {
    let caught: unknown;
    try {
      readIslandConfig(moduleOf(initializer));
    } catch (error) {
      caught = error;
    }
    expect(caught, label).toBeInstanceOf(OpenElementError);
    const error = caught as OpenElementError;
    expect(error.code, label).toBe('ISLAND_METADATA_ERROR');
    expect(error.message, label).toContain('defineIslandConfig() is removed');
    expect(error.message, label).toContain('export const openElement = { ... }');
  }
});

/** The pure-syntactic wrappers the reader is allowed to strip. */
const WRAPPER_POSITIONS: ReadonlyArray<readonly [label: string, wrap: (inner: string) => string]> =
  [
    ['bare', (inner) => inner],
    ['object in parentheses', (inner) => `(${inner})`],
    ['as const on the object', (inner) => `(${inner} as const)`],
    ['satisfies IslandConfig on the object', (inner) => `(${inner} satisfies IslandConfig)`],
    ['non-null assertion on the object', (inner) => `(${inner})!`],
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

// ── Negative control 1: a dynamic call ───────────────────────────────────────

test('a dynamic non-object initializer keeps its refusal through every pure wrapper', () => {
  const dynamic = [
    `makeIslandConfig({ root: 'shadow' })`,
    `factory.makeIslandConfig({ root: 'shadow' })`,
    `makeConfig({ root: 'shadow' })`,
  ];
  for (const value of dynamic) {
    for (const [label, wrap] of WRAPPER_POSITIONS) {
      const error = refusalOf(moduleOf(wrap(value)));
      expect(error, `${value} — ${label}`).not.toBeNull();
      expect(error!.code, `${value} — ${label}`).toBe('ISLAND_METADATA_ERROR');
      expect(error!.message, `${value} — ${label}`).toContain(
        'openElement export must be a static object literal',
      );
    }
  }
});

// ── Negative control 2: a chained operation on the object result ─────────────

test('a chained operation on an object wrapper keeps its refusal', () => {
  const chained = [
    `({ root: 'shadow' }).root`,
    `({ root: 'shadow' })['root']`,
    `(({ root: 'shadow' }) as const).root`,
    `({ root: 'shadow' }).tags`,
    `({ root: 'shadow' })!.root`,
  ];
  for (const value of chained) {
    const error = refusalOf(moduleOf(value));
    expect(error, value).not.toBeNull();
    expect(error!.code, value).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, value).toContain('openElement export must be a static object literal');
  }
});

// ── Negative control 3: a duplicate key in the config object ─────────────────

test('a duplicate config key keeps its refusal through every pure wrapper', () => {
  const duplicated = `{ root: 'shadow', root: 'light' }`;
  for (const [label, wrap] of WRAPPER_POSITIONS) {
    const error = refusalOf(moduleOf(wrap(duplicated)));
    expect(error, label).not.toBeNull();
    expect(error!.code, label).toBe('ISLAND_METADATA_ERROR');
    expect(error!.message, label).toContain('duplicate metadata key "root"');
  }
});

// ── Negative control 4: genuinely non-static metadata behind pure wrappers ───

test('a variable, a call and a computed key stay refused behind pure wrappers', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    [`const config = { root: 'shadow' };`, `config`],
    [`const config = { root: 'shadow' };`, `config as IslandConfig`],
    [`const config = { root: 'shadow' };`, `(config)`],
    [`const root = 'shadow';`, `{ root }`],
    [`const root = 'shadow';`, `({ root: root } satisfies IslandConfig)`],
    [`const root = 'shadow';`, `({ root: getRoot() as const })`],
    [`const key = 'root';`, `({ [key]: 'shadow' } as const)`],
    [`const base = { root: 'shadow' };`, `({ ...base } as const)`],
  ];
  for (const [declaration, initializer] of cases) {
    const source = `${declaration}\n${PROLOGUE}export const openElement = ${initializer};\n`;
    const error = refusalOf(source);
    expect(error, initializer).not.toBeNull();
    expect(error!.code, initializer).toBe('ISLAND_METADATA_ERROR');
  }
});

test('a non-object initializer is refused with the pure object guidance', () => {
  for (const value of [`1`, `'shadow'`, `null`, `undefined`, `true`]) {
    const error = refusalOf(moduleOf(value));
    expect(error, value).not.toBeNull();
    expect(error!.message, value).toContain('openElement export must be a static object literal');
  }
});
