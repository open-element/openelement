/**
 * S1-04 — the dev live-sheet channel has ONE spelling: the CONSTRUCTOR
 * annotation (`Ctor.__oeDevLiveStyles`), never a descriptor field.
 *
 * The 2026-11-22 dev live-sheet decision made dev HMR adopt a live
 * `CSSStyleSheet` object that a CSS-only edit re-fills in place. The compiler
 * never emits that fact (it is dev-only, injected by the generated client
 * entry after the module evaluates), so the descriptor literal — a
 * module-local constant — can never carry it. The old contract still declared
 * `GeneratedElementDescriptor.devLiveStyles` and normalization copied it into
 * `NormalizedDescriptor`, but nothing read the copy: the one reader
 * (`generatedClientStyles`) reads the constructor, because the class is the
 * global the dev entry can reach. This guard pins the single channel and
 * proves the dead descriptor field stays deleted.
 */
import { expect, test } from 'vitest';
import { STATIC_STYLES_MARKER } from '@openelement/protocol/part-program';
import { STYLE_SHEET_URL, type StyleSheetLike } from '@openelement/protocol/style-sheet';
import { normalizeDescriptor } from '../../src/internal/compiled/generated-element/descriptor.ts';
import { generatedClientStyles } from '../../src/internal/compiled/generated-element/generated-client-styles.ts';

function sheet(label: string): StyleSheetLike {
  return {
    cssRules: [],
    replaceSync(): void {
      void label;
    },
  };
}

function descriptorWith(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag: 'oe-live-sheet-guard',
    root: 'shadow-open',
    createRecipe: () => ({}),
    ...extra,
  };
}

test('the normalized descriptor carries no devLiveStyles row', () => {
  const live = [sheet('live')];
  const normalized = normalizeDescriptor(
    descriptorWith({ devLiveStyles: live }) as unknown as Parameters<typeof normalizeDescriptor>[0],
  );
  expect(
    Object.prototype.hasOwnProperty.call(normalized, 'devLiveStyles'),
    'the descriptor is not a dev live-sheet channel',
  ).toBe(false);
  expect(
    (normalized as unknown as Record<string, unknown>).devLiveStyles,
    'a descriptor-supplied live sheet is dropped, never carried into normalization',
  ).toBeUndefined();
});

test('the constructor annotation is the ONE dev live-sheet channel', () => {
  const live = [sheet('live')] as const;
  class Annotated {}
  (Annotated as unknown as { __oeDevLiveStyles: readonly StyleSheetLike[] }).__oeDevLiveStyles =
    live;

  // A dev live sheet is adopted even into an ADOPTED (DSD) root: that is the
  // point of the field. `canAdoptDeclared=false` is that root's gate.
  expect(generatedClientStyles(Annotated, [], false)).toBe(live);

  // Build never annotates: an adopted root falls back to the link-only rule.
  class Build {}
  expect(generatedClientStyles(Build, [], false)).toBeUndefined();
  // And a shell-created root keeps the declared client-only sheet path.
  const declared = [sheet('declared')] as const;
  expect(generatedClientStyles(Build, declared, true)).toBe(declared);
});

test('adopted DSD inline adoption is skipped only by a direct marked style, never by a marked external link', () => {
  type FakeNode = Node & { nextSibling: Node | null };
  const chainRoot = (children: readonly FakeNode[]): ShadowRoot => {
    for (const [index, child] of children.entries()) {
      child.nextSibling = children[index + 1] ?? null;
    }
    return { nodeType: 11, firstChild: children[0] ?? null } as unknown as ShadowRoot;
  };
  const node = (nodeName: string, attributes: readonly string[]): FakeNode =>
    ({
      nodeType: 1,
      nodeName,
      hasAttribute: (name: string) => attributes.includes(name),
      nextSibling: null,
    }) as unknown as FakeNode;
  const markedStyle = node('STYLE', [STATIC_STYLES_MARKER]);
  const markedLink = node('LINK', ['rel', 'stylesheet', STATIC_STYLES_MARKER]);
  const container = {
    nodeType: 1,
    nodeName: 'DIV',
    hasAttribute: () => false,
    firstChild: markedStyle,
    nextSibling: null,
  } as unknown as FakeNode;
  const inline = [sheet('inline')] as const;
  const urlSheet = {
    ...sheet('url'),
    [STYLE_SHEET_URL]: '/client/assets/page.css',
  } as StyleSheetLike;
  class Build {}

  expect(generatedClientStyles(Build, inline, false, chainRoot([markedLink]))).toEqual(inline);
  expect(generatedClientStyles(Build, [urlSheet], false, chainRoot([markedLink]))).toBeUndefined();
  expect(generatedClientStyles(Build, inline, false, chainRoot([container]))).toEqual(inline);
  expect(generatedClientStyles(Build, inline, false, chainRoot([markedStyle]))).toBeUndefined();
});
