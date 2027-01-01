/**
 * Modern-web checks for the morph runtime (audit remediation #9):
 * - viewport continuity reads the modern scrollX/scrollY properties rather
 *   than the deprecated pageXOffset/pageYOffset aliases;
 * - declarative shadow root options (clonable, serializable, slotAssignment)
 *   are forwarded to attachShadow, including the deferred-root holder.
 */
import { expect, test } from 'vitest';
import { createMorphScrollRestore } from '../src/vite/internal/ssg/morph-scroll-restore.ts';
import { createMorphWebkitFix } from '../src/vite/internal/ssg/morph-webkit-fix.ts';

test('morph scroll restore reads scrollX/scrollY and restores via scrollTo', () => {
  const scrollToCalls: number[][] = [];
  const win = {
    scrollX: 12,
    scrollY: 345,
    // Deprecated aliases with different values must never be read.
    pageXOffset: 999,
    pageYOffset: 999,
    scrollTo: (x: number, y: number) => {
      scrollToCalls.push([x, y]);
    },
  } as unknown as Window & typeof globalThis;
  const scroll = createMorphScrollRestore({ win });
  expect(scroll.captureScroll()).toEqual({ x: 12, y: 345 });
  scroll.restoreScroll({ x: 3, y: 4 });
  expect(scrollToCalls).toEqual([[3, 4]]);
});

interface DsdRunResult {
  attached: ShadowRootInit[];
  holderOptions: ShadowRootInit[];
  appended: unknown[];
  created: unknown[];
  removed: number;
}

function runInstantiateDsd(
  attributes: Record<string, string>,
  hostCustomElementRegistry?: object,
): DsdRunResult {
  const attached: ShadowRootInit[] = [];
  const holderOptions: ShadowRootInit[] = [];
  const appended: unknown[] = [];
  const created: unknown[] = [];
  let removed = 0;
  const holderRoot = {
    nodeType: 11,
    appendChild(node: unknown) {
      appended.push(node);
      return node;
    },
    querySelectorAll: () => [],
  };
  const template = {
    parentNode: null as unknown,
    content: {
      nodeType: 11,
      ownerDocument: {
        createElement: () => ({
          attachShadow: (options: ShadowRootInit) => {
            holderOptions.push(options);
            return holderRoot;
          },
        }),
      },
    },
    hasAttribute: (name: string) => Object.prototype.hasOwnProperty.call(attributes, name),
    getAttribute: (name: string) => attributes[name] ?? null,
    remove: () => {
      removed += 1;
    },
  };
  const host = {
    shadowRoot: null as unknown,
    customElementRegistry: hostCustomElementRegistry,
    attachShadow(options: ShadowRootInit) {
      attached.push(options);
      const root = {
        nodeType: 11,
        appendChild(node: unknown) {
          appended.push(node);
          return node;
        },
        querySelectorAll: () => [],
      };
      host.shadowRoot = root;
      return root;
    },
  };
  template.parentNode = host;
  const fragment = { nodeType: 11, querySelectorAll: () => [template] };
  const win = {
    document: {
      importNode: (node: unknown) => ({
        shadowRoot: { nodeType: 11, importedHolder: node },
      }),
    },
  };
  const webkit = createMorphWebkitFix({ win: win as unknown as Window & typeof globalThis });
  webkit.instantiateDsd(fragment as unknown as Node, created as ShadowRoot[]);
  return { attached, holderOptions, appended, created, removed };
}

test.each([
  [
    {},
    { mode: 'open', delegatesFocus: false },
    'DSD without optional attributes keeps the minimal attachShadow options',
  ],
  [
    { shadowrootdelegatesfocus: '', shadowrootclonable: '' },
    { mode: 'open', delegatesFocus: true, clonable: true },
    'shadowrootclonable forwards clonable:true',
  ],
  [
    { shadowrootserializable: '', shadowrootslotassignment: 'manual' },
    {
      mode: 'open',
      delegatesFocus: false,
      serializable: true,
      slotAssignment: 'manual',
    },
    'serializable and manual slot assignment forward',
  ],
  [
    { shadowrootslotassignment: 'named' },
    { mode: 'open', delegatesFocus: false, slotAssignment: 'named' },
    'slotAssignment named forwards',
  ],
  [
    { shadowrootslotassignment: 'bogus' },
    { mode: 'open', delegatesFocus: false, slotAssignment: 'named' },
    'any other slot assignment value falls back to named',
  ],
])('DSD attribute forwarding: %s', (extra, expected) => {
  const result = runInstantiateDsd({ shadowrootmode: 'open', ...extra });
  expect(result.attached).toEqual([expected]);
  expect(result.created).toHaveLength(1);
  expect(result.removed).toEqual(1);
});

test('deferred DSD holder mirrors serializable and slotAssignment while staying clonable', () => {
  const result = runInstantiateDsd(
    {
      shadowrootmode: 'open',
      shadowrootcustomelementregistry: '',
      shadowrootserializable: '',
      shadowrootslotassignment: 'manual',
    },
    {},
  );
  expect(result.attached).toEqual([
    {
      mode: 'open',
      delegatesFocus: false,
      serializable: true,
      slotAssignment: 'manual',
      customElementRegistry: null,
    },
  ]);
  expect(result.holderOptions).toEqual([
    {
      mode: 'open',
      customElementRegistry: null,
      clonable: true,
      serializable: true,
      slotAssignment: 'manual',
    },
  ]);
  // holderRoot.append(template.content) and root.append(imported shadow root)
  expect(result.appended).toHaveLength(2);
});

test('deferred DSD holder keeps the minimal clonable options when optional attributes are absent', () => {
  const result = runInstantiateDsd(
    { shadowrootmode: 'open', shadowrootcustomelementregistry: '' },
    {},
  );
  expect(result.attached).toEqual([
    { mode: 'open', delegatesFocus: false, customElementRegistry: null },
  ]);
  expect(result.holderOptions).toEqual([
    { mode: 'open', customElementRegistry: null, clonable: true },
  ]);
});
