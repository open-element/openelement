/**
 * The component-stylesheet channel (alpha15 S lane) at the runtime level.
 *
 * The DSD serializer declares framework-generated component CSS as a marked
 * external `<link rel="stylesheet">`; the runtime's one adoption owner
 * (themeManager.applyStyles) must NOT adopt a second constructable copy into a
 * root whose own markup already references that URL. These tests pin the two
 * halves of that contract without a DOM implementation:
 *
 *   - the request-time setter/reader the generated SSR entry feeds;
 *   - link-delivered sheets are skipped, everything else is adopted, and
 *     unmarked/foreign links never satisfy the delivery check.
 */
import { beforeEach, expect, test, vi } from 'vitest';
import {
  STYLE_SHEET_READY,
  STYLE_SHEET_URL,
  type StyleSheetLike,
} from '@openelement/protocol/style-sheet';
import { STATIC_STYLES_MARKER } from '@openelement/protocol/part-program';
import {
  __setRequestTimeStyleSheetUrls,
  requestTimeIslandStyleLinks,
  requestTimeStyleLinks,
} from '../src/internal/compiled/server/style-links.ts';
import { setErrorTelemetryHook, StyleErrorCode } from '../src/internal/core/errors.ts';
import { CompiledStyleScope, themeManager } from '../src/open-element-styles.ts';

/** A sheet double carrying the external-identity key. */
function sheetWithUrl(url: string | undefined): StyleSheetLike {
  const sheet = { cssRules: [], replaceSync: () => {} } as StyleSheetLike & Record<string, unknown>;
  if (url !== undefined) (sheet as Record<string, unknown>)[STYLE_SHEET_URL] = url;
  return sheet;
}

/** A shadow-root double: exactly the surface applyStyles touches. */
function rootWithLinks(links: readonly { href: string; marked: boolean }[]): ShadowRoot {
  const nodes = links.map((link) => {
    const attributes = new Map<string, string>([['href', link.href]]);
    if (link.marked) {
      // The canonical marked-link shape: rel=stylesheet + the static-styles marker.
      attributes.set('rel', 'stylesheet');
      attributes.set(STATIC_STYLES_MARKER, '');
    }
    return {
      nodeType: 1,
      nodeName: 'LINK',
      getAttribute: (name: string) => attributes.get(name) ?? null,
      hasAttribute: (name: string) => attributes.has(name),
    };
  });
  return {
    host: {},
    adoptedStyleSheets: [],
    querySelectorAll: (selector: string) =>
      selector.includes(STATIC_STYLES_MARKER) && selector.includes('rel="stylesheet"') ? nodes : [],
  } as unknown as ShadowRoot;
}

beforeEach(() => {
  themeManager.resetStyles();
  __setRequestTimeStyleSheetUrls(null);
});

test('the request-time setter/reader carries the emitted URLs', () => {
  expect(requestTimeStyleLinks()).toEqual([]);
  __setRequestTimeStyleSheetUrls(['/client/assets/abc.css']);
  expect(requestTimeStyleLinks()).toEqual(['/client/assets/abc.css']);
  __setRequestTimeStyleSheetUrls(null);
  expect(requestTimeStyleLinks()).toEqual([]);
});

test('the process channel is one last-writer-wins configuration for both halves (DES-01)', () => {
  // The generated server entry calls this setter once at process startup, with
  // both halves in one write: the document URL list and the per-island map.
  __setRequestTimeStyleSheetUrls(
    ['/client/assets/doc-a.css'],
    [
      ['open-shadow', ['/client/assets/shadow-a.css']],
      ['open-carrier-null', null],
    ],
  );
  expect(requestTimeStyleLinks()).toEqual(['/client/assets/doc-a.css']);
  expect(requestTimeIslandStyleLinks('open-shadow')).toEqual(['/client/assets/shadow-a.css']);
  // `null` is the declared-but-carrier-unavailable state, distinct from absent.
  expect(requestTimeIslandStyleLinks('open-carrier-null')).toBeNull();
  expect(requestTimeIslandStyleLinks('never-declared')).toBeUndefined();

  // A later write replaces the WHOLE process configuration (one app per server
  // process; the channel is process configuration, not per-request state).
  __setRequestTimeStyleSheetUrls(['/client/assets/doc-b.css'], [['open-shadow', null]]);
  expect(requestTimeStyleLinks()).toEqual(['/client/assets/doc-b.css']);
  expect(requestTimeIslandStyleLinks('open-shadow')).toBeNull();
  expect(requestTimeIslandStyleLinks('open-carrier-null')).toBeUndefined();

  // The documented "no framework stylesheet" state.
  __setRequestTimeStyleSheetUrls(null);
  expect(requestTimeStyleLinks()).toEqual([]);
  expect(requestTimeIslandStyleLinks('open-shadow')).toBeUndefined();
});

test('a link-delivered sheet is not adopted a second time', () => {
  const sheet = sheetWithUrl('/client/assets/abc.css');
  const root = rootWithLinks([{ href: '/client/assets/abc.css', marked: true }]);
  themeManager.applyStyles(root, [sheet]);
  expect(root.adoptedStyleSheets, 'no duplicate adoption for a delivered URL').toEqual([]);
});

test('a sheet with no delivered link adopts as before', () => {
  const sheet = sheetWithUrl('/client/assets/other.css');
  const root = rootWithLinks([{ href: '/client/assets/abc.css', marked: true }]);
  themeManager.applyStyles(root, [sheet]);
  expect(root.adoptedStyleSheets).toEqual([sheet]);
});

test('a sheet without an external identity is never treated as delivered', () => {
  const sheet = sheetWithUrl(undefined);
  const root = rootWithLinks([{ href: '/client/assets/abc.css', marked: true }]);
  themeManager.applyStyles(root, [sheet]);
  expect(root.adoptedStyleSheets).toEqual([sheet]);
});

test('a link with a different href does not satisfy the delivery', () => {
  const sheet = sheetWithUrl('/client/assets/abc.css');
  const root = rootWithLinks([{ href: '/client/assets/xyz.css', marked: true }]);
  themeManager.applyStyles(root, [sheet]);
  expect(root.adoptedStyleSheets).toEqual([sheet]);
});

test('globally registered sheets follow the same rule', () => {
  const sheet = sheetWithUrl('/client/assets/abc.css');
  themeManager.registerStyles([sheet]);
  const delivered = rootWithLinks([{ href: '/client/assets/abc.css', marked: true }]);
  themeManager.applyStyles(delivered);
  expect(delivered.adoptedStyleSheets).toEqual([]);
  const missing = rootWithLinks([]);
  themeManager.applyStyles(missing);
  expect(missing.adoptedStyleSheets).toEqual([sheet]);
});

test('shadow disconnect preserves pre-existing sheets even when also requested', () => {
  const root = rootWithLinks([]);
  const external = sheetWithUrl('/external.css');
  root.adoptedStyleSheets = [external as unknown as CSSStyleSheet];
  const global = sheetWithUrl('/global.css');
  themeManager.registerStyles([external, global]);
  const scope = new CompiledStyleScope();
  scope.connect(root, Object.freeze([global, external, global]));
  expect(root.adoptedStyleSheets).toEqual([external, global]);
  // A later adoption of the same object belongs to its external caller.
  root.adoptedStyleSheets.push(global as unknown as CSSStyleSheet);
  scope.disconnect();
  expect(root.adoptedStyleSheets).toEqual([external, global]);
});

test('same-root reconnect replaces only owned sheets and releases them on an empty update', () => {
  const root = rootWithLinks([]);
  const scope = new CompiledStyleScope();
  const first = sheetWithUrl('/first.css');
  const next = sheetWithUrl('/next.css');
  const external = sheetWithUrl('/external.css');
  scope.connect(root, first);
  root.adoptedStyleSheets.push(external as unknown as CSSStyleSheet);
  scope.connect(root, first);
  expect(root.adoptedStyleSheets).toEqual([first, external]);
  scope.connect(root, next);
  expect(root.adoptedStyleSheets).toEqual([external, next]);
  scope.connect(root);
  expect(root.adoptedStyleSheets).toEqual([external]);
});

test('link delivery still observes readiness without taking ownership of later adoptions', async () => {
  const root = rootWithLinks([{ href: '/linked.css', marked: true }]);
  const scope = new CompiledStyleScope();
  const failure = new Error('replacement failed');
  const linked = { ...sheetWithUrl('/linked.css'), [STYLE_SHEET_READY]: Promise.reject(failure) };
  const reports: unknown[] = [];
  const unsubscribe = setErrorTelemetryHook((error) => reports.push(error));
  try {
    scope.connect(root, linked);
    expect(root.adoptedStyleSheets).toEqual([]);
    await Promise.resolve();
    await Promise.resolve();
    expect(reports).toMatchObject([{ code: StyleErrorCode.SHEET_LOAD_FAILED, cause: failure }]);
    root.adoptedStyleSheets = [linked as unknown as CSSStyleSheet];
    scope.disconnect();
    expect(root.adoptedStyleSheets).toEqual([linked]);
  } finally {
    unsubscribe();
  }
});

test('a failed same-root adoption leaves the previous ownership intact', () => {
  const root = rootWithLinks([]);
  const scope = new CompiledStyleScope();
  const original = sheetWithUrl('/first.css');
  scope.connect(root, original);
  Object.defineProperty(root, 'adoptedStyleSheets', { writable: false });
  expect(() => scope.connect(root, sheetWithUrl('/next.css'))).toThrow(TypeError);
  expect(root.adoptedStyleSheets).toEqual([original]);
  Object.defineProperty(root, 'adoptedStyleSheets', { writable: true });
  scope.disconnect();
  expect(root.adoptedStyleSheets).toEqual([]);
});

test('a foreign shadow root owns its adoptions but a light child shares that tree', () => {
  vi.stubGlobal('ShadowRoot', class {});
  try {
    const root = rootWithLinks([]);
    Object.assign(root, { nodeType: 11, getRootNode: () => root });
    // A light element can expose its own properties with these names.
    const light = {
      nodeType: 1,
      host: {},
      adoptedStyleSheets: [],
      getRootNode: () => root,
    } as unknown as HTMLElement;
    const owned = sheetWithUrl('/owned.css');
    const shared = sheetWithUrl('/shared.css');
    const shadowScope = new CompiledStyleScope();
    const lightScope = new CompiledStyleScope();
    shadowScope.connect(root, owned);
    lightScope.connect(light, shared);
    expect(root.adoptedStyleSheets).toEqual([owned, shared]);
    lightScope.disconnect();
    shadowScope.disconnect();
    expect(root.adoptedStyleSheets).toEqual([shared]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('moving from an owned root to a shared tree leaves light styles installed', () => {
  const root = rootWithLinks([]);
  const shared = rootWithLinks([]);
  const light = { getRootNode: () => shared } as unknown as HTMLElement;
  const scope = new CompiledStyleScope();
  const sheet = sheetWithUrl('/shared.css');
  scope.connect(root, sheet);
  scope.connect(light, sheet);
  expect(root.adoptedStyleSheets).toEqual([]);
  scope.disconnect();
  expect(shared.adoptedStyleSheets).toEqual([sheet]);
});

test('a partial live-list write rolls back and a failed disconnect can retry', () => {
  const root = rootWithLinks([]);
  const scope = new CompiledStyleScope();
  const external = sheetWithUrl('/external.css');
  const original = sheetWithUrl('/original.css');
  root.adoptedStyleSheets = [external as unknown as CSSStyleSheet];
  scope.connect(root, original);
  const live = root.adoptedStyleSheets;
  const failure = new Error('adoption refused');
  let refuse = false;
  Object.defineProperty(root, 'adoptedStyleSheets', {
    get: () => live,
    set(sheets: CSSStyleSheet[]) {
      // An invalid final sheet can leave the valid prefix in the same array.
      live.splice(0, live.length, ...sheets);
      if (refuse) {
        refuse = false;
        live.pop();
        throw failure;
      }
    },
  });
  refuse = true;
  expect(() =>
    scope.connect(root, [sheetWithUrl('/next.css'), sheetWithUrl('/foreign.css')]),
  ).toThrow(failure);
  expect(live).toEqual([external, original]);
  refuse = true;
  expect(() => scope.disconnect()).toThrow(failure);
  expect(live).toEqual([external, original]);
  scope.disconnect();
  expect(live).toEqual([external]);
});
