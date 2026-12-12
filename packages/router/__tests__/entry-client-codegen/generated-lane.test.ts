import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, vi } from 'vitest';
import ts from 'typescript';
import { build } from 'vite';
import type { IslandDecl } from '@openelement/protocol/ssg';
import {
  ELEMENT_DOCUMENT_SERVICES_RUNTIME_SPECIFIER,
  clientEntryHasClientJs,
  generateClientEntry,
} from '../../src/vite/internal/ssg/entry-client-codegen.ts';
import { VIRTUAL_RUNTIME_SPECIFIERS } from '../../src/vite/internal/ssg/entry-generators.ts';
import { buildClientIslandEntries } from '../../src/vite/internal/ssg/client-island-entries.ts';
import type { ClientIslandDeliveryEntry } from '../../src/vite/internal/ssg/delivery.ts';
import {
  GENERATED_LANE_OWNED_KINDS,
  ownsGeneratedLaneKind,
  type GeneratedElementHostIdentity,
} from '../../src/vite/internal/ssg/generated-element-host-metadata.ts';
import {
  classifyPageModule,
  type PageModuleFacts,
} from '../../src/vite/internal/ssg/page-classification.ts';

/** One scan-shaped local-island metadata record carrying a generated-lane fact. */
function islandMeta(generatedElementHost?: {
  readonly kind: string;
  readonly component: string;
}): Record<string, Partial<IslandDecl>> {
  if (generatedElementHost === undefined) return { 'gen-page': {} };
  return {
    'gen-page': { generatedElementHost } as unknown as Partial<IslandDecl>,
  };
}

function generatedEntries(
  kind: 'producer' | 'missing-producer' | 'light-producer' | 'light-no-producer' = 'producer',
): ClientIslandDeliveryEntry[] {
  return buildClientIslandEntries({
    root: '/proj',
    islandsDir: 'app/islands',
    islandTagNames: ['gen-page'],
    islandFiles: ['gen-page.tsx'],
    islandMeta: islandMeta({ kind, component: 'GenPage' }),
    packageIslandDecls: [],
    compilerBehaviorDecls: [],
  });
}

function classEntries(): ClientIslandDeliveryEntry[] {
  return buildClientIslandEntries({
    root: '/proj',
    islandsDir: 'app/islands',
    islandTagNames: ['class-card'],
    islandFiles: ['class-card.tsx'],
    islandMeta: islandMeta(),
    packageIslandDecls: [],
    compilerBehaviorDecls: [],
  });
}

test('buildClientIslandEntries propagates the generated lane fact from the scan carrier', () => {
  for (const kind of [
    'producer',
    'missing-producer',
    'light-producer',
    'light-no-producer',
  ] as const) {
    const [entry] = generatedEntries(kind);
    expect(entry?.generatedLane, kind).toBe(true);
  }
  // A class-lane island (no generated host identity) carries no lane fact.
  const [classIsland] = classEntries();
  expect(classIsland?.generatedLane).toBeUndefined();
});

test('generated-only entry keeps its factories but never waits for the executor runtime', () => {
  const entries = generatedEntries();
  const entry = generateClientEntry(entries);
  expect(clientEntryHasClientJs(entries)).toBe(true);
  // The entry is not the island-free/style-only placeholder.
  expect(entry).not.toContain('no client islands');
  // No executor runtime loader or element-services dynamic import.
  expect(entry).not.toContain('__loadElementRuntime');
  expect(entry).not.toContain('element-services');
  expect(entry).not.toContain('registerGlobalStyles');
  // The generated factory is import-then-define, no Promise.all runtime wait.
  const generatedPath = entries[0]!.modulePath;
  expect(entry).toContain(`return import(${JSON.stringify(generatedPath)}).then(function (mod) {`);
  // Strategy scheduling still exists: the island activates on its strategy.
  expect(entry).toContain('createIslandScheduler');
  expect(entry).toContain('"gen-page": function () {');
});

test('Vite ships the registered default and named constructors without generated SSR exports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-island-projection-'));
  try {
    const single = join(root, 'single.js');
    const group = join(root, 'group.js');
    await Promise.all([
      writeFile(
        single,
        `
        export default class { static marker = 'single-default'; }
        export function Single__ssrHost() { return 'SINGLE_SERVER_RENDER_MARKER'; }
      `,
      ),
      writeFile(
        group,
        `
        export default class { static marker = 'group-default'; }
        export class GroupNamed { static marker = 'group-named'; }
        export function Group__ssrHost() { return 'GROUP_SERVER_RENDER_MARKER'; }
      `,
      ),
    ]);
    const entry = generateClientEntry([
      { tagName: 'single-default', modulePath: single, strategy: 'load', generatedLane: true },
      {
        tagName: 'group-default',
        modulePath: group,
        strategy: 'load',
        generatedLane: true,
        tags: ['group-default', 'group-named'],
        exportNames: { 'group-named': 'GroupNamed' },
      },
    ]);
    const virtual = new Map([
      ['virtual:projection-test-entry', entry],
      [
        VIRTUAL_RUNTIME_SPECIFIERS.scheduler,
        `export function createIslandScheduler({ map }) {
          globalThis.activation = Promise.all(Object.values(map).map((activate) => activate()));
        }`,
      ],
      [
        ELEMENT_DOCUMENT_SERVICES_RUNTIME_SPECIFIER,
        `export function ensureDeepFragmentNavigation() {}
        export function ensurePreHydrationClickCapture() {}`,
      ],
    ]);
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      build: {
        target: 'esnext',
        modulePreload: false,
        rollupOptions: {
          input: 'virtual:projection-test-entry',
          output: { entryFileNames: 'client.mjs', chunkFileNames: '[name].mjs' },
        },
      },
      plugins: [
        {
          name: 'projection-test-entry',
          resolveId: (id) => (virtual.has(id) ? '\0' + id : null),
          load: (id) => virtual.get(id.slice(1)),
        },
      ],
    });
    const dist = join(root, 'dist');
    const modules = await Promise.all(
      (await readdir(dist)).map((file) => readFile(join(dist, file), 'utf8')),
    );
    const code = modules.join('\n');
    expect(code).not.toMatch(/__ssrHost|SERVER_RENDER_MARKER/);
    const registered = new Map<string, { marker: string }>();
    const browser = {
      customElements: {
        get: (tag: string) => registered.get(tag),
        define: (tag: string, constructor: { marker: string }) => registered.set(tag, constructor),
      },
      document: { createElement: () => ({ relList: { supports: () => true } }) },
      window: {},
    };
    for (const [name, value] of Object.entries(browser)) vi.stubGlobal(name, value);
    vi.stubGlobal('activation', undefined);
    await import(/* @vite-ignore */ pathToFileURL(join(dist, 'client.mjs')).href);
    const activation = (globalThis as { activation?: Promise<unknown> }).activation;
    expect(activation).toBeInstanceOf(Promise);
    await activation;
    expect([...registered].map(([tag, constructor]) => [tag, constructor.marker]).sort()).toEqual([
      ['group-default', 'group-default'],
      ['group-named', 'group-named'],
      ['single-default', 'single-default'],
    ]);
  } finally {
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  }
});

test('native and generated islands use the same constructor activation path', () => {
  const island: ClientIslandDeliveryEntry = {
    tagName: 'native-card',
    modulePath: '/abs/app/islands/native-card.js',
    strategy: 'load',
  };
  const generated = generatedEntries()[0]!;
  const code = generateClientEntry([island, generated]);
  expect(code).not.toContain('__loadElementRuntime');
  expect(code).toContain('return import("/abs/app/islands/native-card.js")');
  expect(code).toContain(`return import(${JSON.stringify(generated.modulePath)})`);
});

test('a generated island with hydrate:none stays zero-client-JS', () => {
  const entries = buildClientIslandEntries({
    root: '/proj',
    islandsDir: 'app/islands',
    islandTagNames: ['gen-page'],
    islandFiles: ['gen-page.tsx'],
    islandMeta: islandMeta({ kind: 'producer', component: 'GenPage' }),
    packageIslandDecls: [],
    compilerBehaviorDecls: [],
  });
  // hydrate:none is materialized by the scanner strategy; model it directly for
  // the zero-JS shape (the lane fact is orthogonal to the strategy).
  const noneEntry = { ...entries[0]!, strategy: 'none' as const };
  const entry = generateClientEntry([noneEntry]);
  expect(clientEntryHasClientJs([noneEntry])).toBe(false);
  expect(entry).toContain('All islands are hydrate:none');
});

// ─── M-4a: ONE generated-lane verdict, two consumers, drift guard ───────────

// .../packages/router/__tests__/entry-client-codegen -> repository root
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROUTER_SRC = resolve(REPO_ROOT, 'packages/router/src');
const LANE_VERDICT_OWNER = resolve(
  ROUTER_SRC,
  'vite/internal/ssg/generated-element-host-metadata.ts',
);

/** The owned kinds (the one verdict's vocabulary). */
const OWNED_KINDS = [
  'producer',
  'missing-producer',
  'light-producer',
  'light-no-producer',
] as const;

/** Every `.ts` file under one directory tree. */
function routerSources(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...routerSources(path));
    else if (entry.name.endsWith('.ts')) files.push(path);
  }
  return files;
}

// Detect one membership expression regardless of layout or quoting. Separate
// switch arms dispatch different work and do not define a membership list.
function hasOwnedKindList(source: string): boolean {
  const file = ts.createSourceFile('lane.ts', source, ts.ScriptTarget.Latest);
  function visit(node: ts.Node): boolean {
    if (
      ts.isArrayLiteralExpression(node) ||
      ts.isObjectLiteralExpression(node) ||
      (ts.isBinaryExpression(node) &&
        (node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken))
    ) {
      const values = new Set<string>();
      const collect = (child: ts.Node): void => {
        if (ts.isStringLiteralLike(child)) values.add(child.text);
        else ts.forEachChild(child, collect);
      };
      collect(node);
      return OWNED_KINDS.every((kind) => values.has(kind));
    }
    return ts.forEachChild(node, visit) ?? false;
  }
  return visit(file);
}

test('M-4a: distinguish repeated membership from a compact per-kind switch', () => {
  expect(
    hasOwnedKindList(
      'new Set(["producer", "missing-producer", "light-producer", "light-no-producer"])',
    ),
  ).toBe(true);
  expect(
    hasOwnedKindList(`kind === 'producer' || kind === 'missing-producer' ||
    kind === 'light-producer' || kind === 'light-no-producer'`),
  ).toBe(true);
  expect(
    hasOwnedKindList(`function read(kind) {
    switch (kind) {
      case 'producer': return 1;
      case 'missing-producer': return 2;
      case 'light-producer': return 3;
      case 'light-no-producer': return 4;
    }
  }`),
  ).toBe(false);
});

/** One full identity per kind of the compiler-owned union (exhaustive). */
function identityFor(kind: GeneratedElementHostIdentity['kind']): GeneratedElementHostIdentity {
  switch (kind) {
    case 'producer':
      return { kind, component: 'GenPage', ssrHostExport: 'GenPage__ssrHost' };
    case 'missing-producer':
    case 'light-producer':
    case 'light-no-producer':
      return { kind, component: 'GenPage' };
    case 'lane-declined':
      return { kind, reason: 'compiler-declined' };
    case 'lane-refused':
      return { kind, diagnostics: [] };
  }
}

const PAGE_FACTS: PageModuleFacts = {
  definePage: true,
  mdx: false,
  compiledElement: false,
  functionPage: undefined,
  pageArgument: undefined,
};

test('M-4a: the owned-kind verdict is ONE exported owner, with no second copy in router source', () => {
  // The set itself and its predicate agree, and the predicate is total over the
  // identity union (an absent carrier is never owned).
  expect([...GENERATED_LANE_OWNED_KINDS].sort()).toEqual([...OWNED_KINDS].sort());
  for (const kind of [
    'producer',
    'missing-producer',
    'light-producer',
    'light-no-producer',
  ] as const) {
    expect(ownsGeneratedLaneKind(kind), kind).toBe(true);
  }
  for (const kind of ['lane-declined', 'lane-refused'] as const) {
    expect(ownsGeneratedLaneKind(kind), kind).toBe(false);
  }
  expect(ownsGeneratedLaneKind(undefined)).toBe(false);

  const files = routerSources(ROUTER_SRC);
  expect(files.length).toBeGreaterThan(100);
  const readers: string[] = [];
  const owners: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    if (file !== LANE_VERDICT_OWNER)
      expect(source, relative(REPO_ROOT, file)).not.toContain('GENERATED_LANE_OWNED_KINDS');
    if (!OWNED_KINDS.every((kind) => source.includes(kind))) continue;
    if (hasOwnedKindList(source)) owners.push(file);
    else readers.push(file);
  }
  expect(owners).toEqual([LANE_VERDICT_OWNER]);
  expect(readers.length).toBeGreaterThan(0);

  // Both consumers read the ONE predicate; neither keeps a kind list of its own.
  for (const consumer of ['client-island-entries.ts', 'page-classification.ts']) {
    const source = readFileSync(resolve(ROUTER_SRC, 'vite/internal/ssg', consumer), 'utf8');
    expect(source, `${consumer} must consume the shared predicate`).toContain(
      'ownsGeneratedLaneKind',
    );
    expect(source, `${consumer} must not declare the owned-kind set`).not.toContain(
      'GENERATED_LANE_OWNED_KINDS',
    );
  }
  // The old private copy in the client-entry builder is gone, not renamed.
  expect(
    readFileSync(resolve(ROUTER_SRC, 'vite/internal/ssg/client-island-entries.ts'), 'utf8'),
  ).not.toContain('light-no-producer');
});

test('M-4a: both consumers resolve every identity kind exactly as the ONE verdict says', () => {
  const kinds: GeneratedElementHostIdentity['kind'][] = [
    'producer',
    'missing-producer',
    'light-producer',
    'light-no-producer',
    'lane-declined',
    'lane-refused',
  ];
  for (const kind of kinds) {
    const owned = ownsGeneratedLaneKind(kind);

    // Consumer 1 (local branch): the client entry's lane fact.
    const [local] = buildClientIslandEntries({
      root: '/proj',
      islandsDir: 'app/islands',
      islandTagNames: ['gen-page'],
      islandFiles: ['gen-page.tsx'],
      islandMeta: {
        'gen-page': { generatedElementHost: identityFor(kind) } as unknown as Partial<IslandDecl>,
      },
      packageIslandDecls: [],
      compilerBehaviorDecls: [],
    });
    expect(local?.generatedLane === true, `local:${kind}`).toBe(owned);

    // Consumer 1 (package branch): the SAME verdict on the SAME predicate.
    const [packaged] = buildClientIslandEntries({
      root: '/proj',
      islandsDir: 'app/islands',
      islandTagNames: [],
      islandFiles: [],
      islandMeta: {},
      packageIslandDecls: [
        {
          tagName: 'gen-page',
          modulePath: '@acme/gen-page',
          source: 'package',
          exportName: 'GenPage',
          generatedElementHost: identityFor(kind),
        } as unknown as IslandDecl,
      ],
      compilerBehaviorDecls: [],
    });
    expect(packaged?.generatedLane === true, `package:${kind}`).toBe(owned);

    // Consumer 2 (page classification): the owning-lane membership test. An
    // owned kind claims the generated-element-page lane; the two refusal kinds
    // keep the legacy class-page answer.
    const classification = classifyPageModule(PAGE_FACTS, {
      filePath: 'gen-page.tsx',
      tagName: 'gen-page',
      generatedLaneKind: kind,
      generatedElementHost: identityFor(kind),
    });
    const classifiedOwned =
      classification.kind === 'unsupported-generated-page' ||
      (classification.kind === 'classified' &&
        classification.pageKind === 'generated-element-page');
    expect(classifiedOwned, `page:${kind}`).toBe(owned);
  }
});

// ─── M-4b: island declaration dedup includes the lane fact ──────────────────

test('duplicate declarations with one native constructor identity deduplicate', () => {
  const same: ClientIslandDeliveryEntry = {
    tagName: 'shared-card',
    modulePath: '/app/shared-card.js',
    strategy: 'idle',
  };
  expect(generateClientEntry([same, { ...same, generatedLane: true }])).toBe(
    generateClientEntry([same]),
  );
  expect(() => generateClientEntry([same, { ...same, exportName: 'Other' }])).toThrow(
    /Conflicting island capability declarations for shared-card/,
  );
});
