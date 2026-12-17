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
import { startDocumentIslands } from '../../src/vite/internal/ssg/document-islands.ts';
import { generateClientEntry } from '../../src/vite/internal/ssg/entry-client-codegen.ts';
import { buildClientIslandEntries } from '../../src/vite/internal/ssg/client-island-entries.ts';

// .../packages/router/__tests__/entry-client-codegen -> repository root
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ELEMENT_DIR = resolve(REPO_ROOT, 'packages/element');

/** One generated-lane island delivery entry (the www shape). */
function generatedLaneEntry(): ReturnType<typeof buildClientIslandEntries>[number] {
  return buildClientIslandEntries({
    root: '/proj',
    islandsDir: 'app/islands',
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

test.each([false, true])(
  'catalogue entry includes form wiring only when enabled: %s',
  (enhancedForms) => {
    const entry = generateClientEntry([generatedLaneEntry()], {
      responseCatalogue: true,
      enhancedForms,
    });
    expect(entry.includes('observeFormEnhancement({')).toBe(enhancedForms);
    expect(entry.includes('actionHeader:')).toBe(enhancedForms);
  },
);

test.each([
  { catalogue: null, tags: [] },
  { catalogue: '[]', tags: [] },
  {
    catalogue: '[["gen-page","visible","/gen.js"],["x-card","visible","/card.js"]]',
    tags: ['gen-page', 'x-card'],
  },
  {
    catalogue:
      '[["x-one","visible","/group.js",null,["/group.css"]],["x-two","visible","/group.js"]]',
    tags: ['x-one', 'x-two'],
  },
])(
  'document bootstrap installs capture only for declared activations: $catalogue',
  async ({ catalogue, tags }) => {
    const addEventListener = vi.fn();
    const src = 'https://example.test/client.js';
    const previousElementSibling =
      catalogue === null
        ? null
        : {
            matches: (selector: string) =>
              selector === 'script[type="application/open-islands+json"]',
            textContent: catalogue,
          };
    const scan = vi.fn();
    const enhance = vi.fn(() => scan);
    const defer = vi.fn<(callback: () => void, delay: number) => void>();
    const preload = vi.fn(() => new Promise<never>(() => {}));
    vi.stubGlobal('document', {
      addEventListener,
      readyState: 'loading',
      querySelectorAll: () => [{ src, previousElementSibling }],
    });
    vi.stubGlobal('window', { setTimeout: defer });
    vi.stubGlobal('addEventListener', vi.fn());
    try {
      startDocumentIslands({
        bootstrapUrl: src,
        preload,
        idleFallbackTimeoutMs: 1,
        strategies: {
          visible: ({ map }, { load }) => {
            if (tags[0] === 'gen-page') {
              // Start before enhance binds its callback, resolve after binding.
              map['gen-page'] = () => Promise.resolve();
              expect(load('gen-page')).toBe(true);
            }
            if (tags[0] === 'x-one') {
              expect(map['x-two']!()).toBe(map['x-one']!());
              expect(preload).toHaveBeenCalledExactlyOnceWith(
                expect.any(Function),
                ['/group.css'],
                src,
              );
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
    [{ tagName: 'native-card', modulePath: '/abs/app/islands/native-card.tsx', strategy: 'load' }],
    { enhancedForms: true },
  );
  expect(code).toContain(VIRTUAL_RUNTIME_SPECIFIERS.documentServices);
  expect(code).toContain('return import("/abs/app/islands/native-card.tsx")');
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
  expect(wrapper).toContain("from '@openelement/element/document-services'");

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
