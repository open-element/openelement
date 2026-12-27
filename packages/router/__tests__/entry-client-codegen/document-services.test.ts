import {
  VIRTUAL_RUNTIME_SPECIFIERS,
  resolveClientRuntime,
} from '../../src/vite/internal/runtime-module-path.ts';
/**
 * These tests pin the document bootstrap's own import and installation order.
 * The emitted-chunk guard separately checks the entry's static graph.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { installMediaStrategy } from '../../src/vite/internal/ssg/island-scheduler.ts';
import { startDocumentIslands } from '../../src/vite/internal/ssg/document-islands.ts';
import {
  createIslandActivationModules,
  generateClientEntry,
  registerIslandRuntime,
} from '../../src/vite/internal/ssg/entry-client-codegen.ts';
import { buildClientIslandEntries } from '../../src/vite/internal/ssg/client-island-entries.ts';

// .../packages/router/__tests__/entry-client-codegen -> repository root
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ELEMENT_DIR = resolve(REPO_ROOT, 'packages/element');

/** One generated-lane island delivery entry (the www shape). */
function generatedLaneEntry(): ReturnType<typeof buildClientIslandEntries>[number] {
  return buildClientIslandEntries({
    root: '/proj',
    islandsDir: 'app/components',
    islandTagNames: ['gen-page'],
    islandFiles: ['gen-page.tsx'],
    islandMeta: {
      'gen-page': {
        generatedElementHost: { kind: 'producer', component: 'GenPage' },
      } as never,
    },
    packageIslandDecls: [],
    compilerBehaviorDecls: [],
  })[0]!;
}

test('a premature activation cannot claim a partial host or queue work on a truncated response', async () => {
  const { register } = await import(
    'data:text/javascript,' + encodeURIComponent(registerIslandRuntime)
  );
  const doc = { readyState: 'loading', querySelector: vi.fn().mockReturnValue(null) };
  const definitions = new Map();
  const define = vi.fn((tag, ctor) => definitions.set(tag, ctor));
  const getConstructor = vi.fn(() => class {});
  vi.stubGlobal('document', doc);
  vi.stubGlobal('customElements', { get: (tag: string) => definitions.get(tag), define });
  try {
    register('order-rows', getConstructor);
    expect(getConstructor).not.toHaveBeenCalled();
    expect(define).not.toHaveBeenCalled();
    // A bootstrap that has already received its host names can still run
    // before the parser reaches EOF. A later call must not define twice.
    doc.querySelector.mockReturnValue({});
    register('order-rows', getConstructor);
    expect(doc.querySelector).toHaveBeenCalledWith(
      'body > script[type="module"][src][data-oe-islands]',
    );
    expect(define).toHaveBeenCalledTimes(1);
    doc.readyState = 'interactive';
    doc.querySelector.mockClear();
    register('order-rows', getConstructor);
    register('another-row', getConstructor);
    expect(doc.querySelector).not.toHaveBeenCalled();
    expect(getConstructor).toHaveBeenCalledTimes(2);
    expect([...definitions.keys()]).toEqual(['order-rows', 'another-row']);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the generated-lane entry statically imports and installs both document services', () => {
  const entry = generateClientEntry([generatedLaneEntry()]);

  // The static import exists and names the stable virtual id (never a
  // filesystem path: the entry is a virtual module, and an absolute path would
  // bake the build machine's checkout into the emitted bytes).
  expect(entry).toContain(VIRTUAL_RUNTIME_SPECIFIERS.documentServices);
  expect(entry).toMatch(/^import \{[^}]*ensureDeepFragmentNavigation[^}]*\} from '/m);
  expect(entry).toContain('ensurePreHydrationClickCapture as __installPreHydrationCapture');

  // Both calls run at entry evaluation, after `__tags` (the capture needs the
  // island list) and before the scheduler is constructed.
  const tagsIndex = entry.indexOf('var __tags = [');
  const deepIndex = entry.indexOf('__installDeepFragments();');
  const captureIndex = entry.indexOf('__installPreHydrationCapture(document, __tags);');
  const schedulerIndex = entry.indexOf('var __scheduler = __schedule({');
  expect(tagsIndex).toBeGreaterThan(-1);
  expect(deepIndex).toBeGreaterThan(tagsIndex);
  expect(captureIndex).toBeGreaterThan(tagsIndex);
  expect(schedulerIndex).toBeGreaterThan(captureIndex);
});

test('the generated-lane entry still carries NO lazy element-runtime loader', () => {
  // The P1 win this fix must not undo: restoring `__loadElementRuntime` to
  // re-install the services would put the generic executor back on every
  // generated-lane page.
  const entry = generateClientEntry([generatedLaneEntry()]);
  expect(entry).not.toContain('__loadElementRuntime');
  expect(entry).not.toContain('element-services');
});

test.each([false, true])(
  'enhanced forms use document services with generated islands: %s',
  (withIsland) => {
    const entry = generateClientEntry(withIsland ? [generatedLaneEntry()] : [], {
      enhancedForms: true,
    });
    expect(entry).toContain(VIRTUAL_RUNTIME_SPECIFIERS.documentServices);
    expect(entry).toContain('__installDeepFragments();');
    expect(entry.includes('__installPreHydrationCapture(document, __tags);')).toBe(withIsland);
    expect(entry.includes('ensurePreHydrationClickCapture')).toBe(withIsland);
    expect(entry).toContain('observeFormEnhancement');
    expect(entry).not.toContain('createEnhanceClient');
    expect(entry).not.toContain('__loadElementRuntime');
    expect(entry).not.toContain('element-services');
  },
);

test.each(['site', 'document'] as const)(
  '%s entry reuses one emitted activation for tags sharing a module',
  (catalogue) => {
    const island = { ...generatedLaneEntry(), tags: ['gen-page', 'gen-panel'] };
    const activations = createIslandActivationModules([island]);
    expect(activations.size).toBe(1);
    const [specifier] = activations.keys();
    const entry = generateClientEntry([island], { catalogue });
    expect(entry.includes('startDocumentIslands')).toBe(catalogue === 'document');
    expect(entry.split(JSON.stringify(specifier))).toHaveLength(2);
    expect(entry).toContain('"gen-panel"');
    expect(entry).not.toContain(island.modulePath);
  },
);

test.each([false, true])(
  'catalogue entry includes form wiring only when enabled: %s',
  (enhancedForms) => {
    const entry = generateClientEntry([generatedLaneEntry()], {
      catalogue: 'document',
      enhancedForms,
    });
    expect(entry.includes('observeFormEnhancement({')).toBe(enhancedForms);
    expect(entry.includes('actionHeader:')).toBe(enhancedForms);
  },
);

test('document delivery evaluates only selected media gates and reuses them on rescan', () => {
  const src = 'https://example.test/entry.js';
  const matches = vi.fn(() => null);
  const unrelated = vi.fn(() => null);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('document', {
    addEventListener: vi.fn(),
    readyState: 'loading',
    querySelectorAll: () => [{ src, getAttribute: () => 'x-first x-first' }],
  });
  vi.stubGlobal('window', {});
  vi.stubGlobal('addEventListener', vi.fn());
  try {
    const load = vi.fn(async () => {});
    startDocumentIslands({
      bootstrapUrl: src,
      entries: { 'x-first': ['media', load, matches], 'x-other': ['media', load, unrelated] },
      idleFallbackTimeoutMs: 1,
      strategies: { media: installMediaStrategy },
      enhance: (_log, _tags, rescan) => {
        rescan();
        return rescan;
      },
    });
    expect(matches).toHaveBeenCalledTimes(1);
    expect(unrelated).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
});

test.each([
  { selection: null, tags: [] },
  { selection: '*', tags: ['gen-page', 'x-card'] },
  { selection: '* unknown-tag', tags: [] },
  { selection: 'x-card *', tags: ['x-card'] },
  { selection: '', tags: [] },
  { selection: 'constructor __proto__ /evil.js unknown-tag', tags: [] },
  { selection: 'gen-page x-card gen-page', tags: ['gen-page', 'x-card'] },
])(
  'document bootstrap installs capture only for admitted activations: $selection',
  async ({ selection, tags }) => {
    const addEventListener = vi.fn();
    const src = 'https://example.test/client.js';
    const getAttribute = (attr: string) => (attr === 'data-oe-islands' ? selection : null);
    const scan = vi.fn();
    const enhance = vi.fn(() => scan);
    const defer = vi.fn<(callback: () => void, delay: number) => void>();
    vi.stubGlobal('document', {
      addEventListener,
      readyState: 'loading',
      querySelectorAll: () => [
        { src, getAttribute },
        { src: src + '.other', getAttribute: () => 'x-card' },
      ],
    });
    vi.stubGlobal('window', { setTimeout: defer });
    vi.stubGlobal('addEventListener', vi.fn());
    try {
      startDocumentIslands({
        bootstrapUrl: src,
        entries: {
          'gen-page': ['visible', () => Promise.resolve()],
          'x-card': ['visible', () => Promise.resolve()],
        },
        idleFallbackTimeoutMs: 1,
        strategies: {
          visible: ({ map }, { load }) => {
            if (tags[0] === 'gen-page') {
              // Start before enhance binds its callback, resolve after binding.
              expect(Object.keys(map)).toEqual(tags);
              expect(load('gen-page')).toBe(true);
            }
            return () => {};
          },
        },
        enhance,
      });
      expect(addEventListener.mock.calls.filter(([type]) => type === 'pointerdown')).toHaveLength(
        tags.length > 0 ? 1 : 0,
      );
      expect(enhance).toHaveBeenCalledWith(expect.any(Object), tags, expect.any(Function));
      if (tags[0] === 'gen-page') {
        expect(defer).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(scan).not.toHaveBeenCalled();
        expect(defer).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 0);
        defer.mock.calls[0]![0]();
        expect(scan).toHaveBeenCalledTimes(1);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

test('a native island keeps document services available before form enhancement installs', () => {
  const code = generateClientEntry(
    [
      {
        tagName: 'native-card',
        modulePath: '/abs/app/components/native-card.tsx',
        strategy: 'load',
      },
    ],
    { enhancedForms: true },
  );
  expect(code).toContain(VIRTUAL_RUNTIME_SPECIFIERS.documentServices);
  expect(code).toContain('return import("/abs/app/components/native-card.tsx")');
  expect(code).not.toMatch(/^__loadElementRuntime\(\);/m);
  expect(code.match(/__installDeepFragments\(\);/g)).toHaveLength(1);
  expect(code.match(/__installPreHydrationCapture\(document, __tags\);/g)).toHaveLength(1);
  expect(code.indexOf('__installDeepFragments();')).toBeLessThan(code.indexOf('var __scheduler'));
});

test('the specifier resolves to the wrapper, and the wrapper reaches no executor entry', () => {
  const wrapperPath = resolveClientRuntime(VIRTUAL_RUNTIME_SPECIFIERS.documentServices);
  expect(wrapperPath, 'the document-services virtual id has no resolution rule').not.toBeNull();
  const wrapper = readFileSync(wrapperPath!, 'utf8');
  // The wrapper re-exports from the narrow element subpath — never the root
  // entry (which installs the hydration executor and Block builders).
  expect(wrapper).toContain("from '@openelement/element/internal/document-services'");

  // Walk the element-side closure the wrapper pulls: the leaf modules must not
  // name any of the six P1 executor entries.
  const leaves = [
    resolve(ELEMENT_DIR, 'src/document-services.ts'),
    resolve(ELEMENT_DIR, 'src/internal/core/deep-fragment.ts'),
    resolve(ELEMENT_DIR, 'src/internal/compiled/runtime/pre-upgrade-capture.ts'),
  ];
  for (const leaf of leaves) {
    const source = readFileSync(leaf, 'utf8');
    // Strip comments first: the doc prose legitimately NAMES the executor
    // modules it explains it avoids, so a raw substring test would fail on the
    // explanation instead of on an edge. Then strip `import type` / `export type`
    // statements: they are erased at build time and contribute no runtime edge —
    // verified independently by the emitted graph, which contains no
    // `runtime/hydrate.ts` module even though pre-upgrade-capture.ts names it in a
    // type-only import for its public parameter shape.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/^[ \t]*(?:import|export)[ \t]+type[ \t][\s\S]*?from[ \t]*'[^']+';?/gm, '');
    for (const forbidden of [
      './program-kernel.ts',
      './hydrate.ts',
      './fresh-dom.ts',
      './kernel.ts',
      '../facade-host.ts',
      '../runtime-program.ts',
    ]) {
      const needle = `from '${forbidden}'`;
      expect(code.includes(needle), `${leaf} must not import ${forbidden}`).toBe(false);
    }
  }
  // Negative control on the walk: the deep-fragment leaf is real and readable.
  expect(
    readFileSync(resolve(ELEMENT_DIR, 'src/internal/core/deep-fragment.ts'), 'utf8'),
  ).toContain('export function ensureDeepFragmentNavigation');
});

test('gate: the new entry shape never calls a __ binding it does not define', () => {
  // 88bda88bf regression class: a shared emission block calling a binding only
  // one shape defines. The document-services calls are emitted on one shape
  // only, so this re-asserts the property for the new call sites.
  const entry = generateClientEntry([generatedLaneEntry()]);
  const defined = new Set<string>();
  for (const pattern of [/\bvar\s+(__\w+)/g, /\bfunction\s+(__\w+)/g, /\bas\s+(__\w+)/g]) {
    for (const match of entry.matchAll(pattern)) defined.add(match[1]);
  }
  const called = new Set<string>();
  for (const match of entry.matchAll(/\b(__\w+)\s*\(/g)) called.add(match[1]);
  expect([...called].filter((name) => !defined.has(name)).sort()).toEqual([]);
});
