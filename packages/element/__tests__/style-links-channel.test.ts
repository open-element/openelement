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
import { beforeEach, expect, test } from 'vitest';
import { STYLE_SHEET_URL, type StyleSheetLike } from '@openelement/protocol/style-sheet';
import { STATIC_STYLES_MARKER } from '@openelement/protocol/part-program';
import {
  __setRequestTimeStyleSheetUrls,
  requestTimeIslandStyleLinks,
  requestTimeStyleLinks,
} from '../src/internal/compiled/server/style-links.ts';
import { themeManager } from '../src/open-element-styles.ts';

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
