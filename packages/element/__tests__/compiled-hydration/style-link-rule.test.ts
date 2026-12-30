/**
 * ONE marked-stylesheet-link rule (S1-05).
 *
 * The marked `<link rel="stylesheet" data-oe-static-styles>` node is written by
 * `style-link-tags.ts` (`serializeStyleLinks` → `formatMarkedStyleLinkTag`) and
 * read by three consumers: the style-adoption guard (theme manager), the
 * static-sibling directory parser and the emitted Strict Claim prefix walk.
 * Before this row each consumer re-derived a piece of the shape (`nodeName ===
 * "LINK"`, a private marker check, its own selector) — and `style-identity.ts`
 * claimed the Strict Claim consumed the resource-identity guard while the claim
 * never called it.
 *
 * This is the consumer-form guard for the settled split: the marked-link SHAPE
 * has one owner and one predicate, the resource-IDENTITY rule has one consumer
 * (the adoption guard), and the claim consumes the shape rule through the
 * leaf-runtime re-export instead of an inline spelling.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { STATIC_STYLES_MARKER } from '@openelement/protocol/part-program';
import { STYLE_SHEET_URL, type StyleSheetLike } from '@openelement/protocol/style-sheet';
import { formatMarkedStyleLinkTag } from '../../src/internal/core/html-escape.ts';
import {
  MARKED_STYLE_LINK_SELECTOR,
  findMarkedStyleLinks,
  hasMarkedInlineStyleNode,
  isMarkedStyleDeliveryNode,
  isMarkedStyleLinkElement,
  isMarkedStyleLinkNode,
  serializeStyleLinks,
} from '../../src/internal/compiled/style-link-tags.ts';
import { adoptStyles } from '../../src/open-element-theme.ts';

/** An element double with exactly the attribute surface the predicate reads. */
function elementDouble(attributes: Record<string, string>, nodeName = 'LINK'): Element {
  const normalized = new Map(
    Object.entries(attributes).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    nodeType: 1,
    nodeName,
    hasAttribute: (name: string) => normalized.has(name.toLowerCase()),
    getAttribute: (name: string) => normalized.get(name.toLowerCase()) ?? null,
  } as unknown as Element;
}

/**
 * Read the canonical writer's own tag into an element double. This is a TEST
 * fixture lexer, not a second production rule: whatever shape the writer emits
 * is what the reader is asked about, so a writer change that breaks the pair
 * reds here instead of agreeing with a hand-typed copy.
 */
function elementFromCanonicalTag(tag: string): Element {
  const attributes: Record<string, string> = {};
  for (const match of tag
    .slice('<link '.length, -' />'.length)
    .matchAll(/([a-z][\w:-]*)(?:="([^"]*)")?/gi)) {
    attributes[match[1]!.toLowerCase()] = match[2] ?? '';
  }
  return elementDouble(attributes);
}

test('the canonical writer output IS the canonical reader shape', () => {
  // Both writer entry points spell the same canonical node: the single-link
  // formatter and the list serializer.
  const tag = formatMarkedStyleLinkTag('/client/assets/card-abc123.css');
  expect(tag).toContain('rel="stylesheet"');
  expect(tag).toContain(STATIC_STYLES_MARKER);
  expect(serializeStyleLinks(['/client/assets/card-abc123.css'])).toBe(tag);

  const element = elementFromCanonicalTag(tag);
  expect(isMarkedStyleLinkElement(element)).toBe(true);
  expect(isMarkedStyleLinkNode(element)).toBe(true);

  // The canonical reader collects the SAME node through the one selector.
  const root = {
    querySelectorAll: (selector: string) => {
      expect(selector).toBe(MARKED_STYLE_LINK_SELECTOR);
      return [element];
    },
  } as unknown as ParentNode;
  expect(findMarkedStyleLinks(root)).toEqual([element]);

  // The selector is built from the SAME marker + rel spelling the writer emits:
  // the writer's own attributes are the oracle, not a hand-copied literal.
  const writerRel = /rel="([^"]*)"/.exec(tag)?.[1];
  expect(writerRel).toBe('stylesheet');
  expect(MARKED_STYLE_LINK_SELECTOR).toContain(`[${STATIC_STYLES_MARKER}]`);
  expect(MARKED_STYLE_LINK_SELECTOR).toContain(`[rel="${writerRel}"]`);
});

test('every near-miss shape is NOT the canonical delivery node', () => {
  const marked = STATIC_STYLES_MARKER;
  const cases: ReadonlyArray<readonly [string, Element]> = [
    ['unmarked stylesheet link', elementDouble({ rel: 'stylesheet', href: '/a.css' })],
    [
      'marked link with a foreign relation',
      elementDouble({ rel: 'preload', href: '/a.css', [marked]: '' }),
    ],
    [
      'marked link with rel spelled differently',
      elementDouble({ rel: 'STYLESHEET', href: '/a.css', [marked]: '' }),
    ],
    ['marked link without rel', elementDouble({ href: '/a.css', [marked]: '' })],
    ['marked non-link element', elementDouble({ rel: 'stylesheet', [marked]: '' }, 'DIV')],
  ];
  for (const [label, element] of cases) {
    expect(isMarkedStyleLinkElement(element), label).toBe(false);
    expect(isMarkedStyleLinkNode(element), label).toBe(false);
  }
  expect(isMarkedStyleLinkNode(null)).toBe(false);
  expect(isMarkedStyleLinkNode({ nodeType: 3 } as unknown as Node)).toBe(false);
});

test('the marked inline DSD style is a delivery prefix node, not link-shaped', () => {
  const inline = elementDouble({ [STATIC_STYLES_MARKER]: '' }, 'STYLE');
  expect(isMarkedStyleDeliveryNode(inline)).toBe(true);
  // The link-only adoption guard and its selector stay link-only.
  expect(isMarkedStyleLinkElement(inline)).toBe(false);
  expect(isMarkedStyleLinkNode(inline)).toBe(false);
  // An unmarked style is authored content, never borrowed delivery markup.
  expect(isMarkedStyleDeliveryNode(elementDouble({}, 'STYLE'))).toBe(false);
  // The marked external link keeps working through the same delivery predicate.
  expect(
    isMarkedStyleDeliveryNode(
      elementFromCanonicalTag(formatMarkedStyleLinkTag('/client/assets/a.css')),
    ),
  ).toBe(true);
});

test('the inline DSD style delivery check reads only the root own direct children', () => {
  type FakeNode = Node & { nextSibling: Node | null };
  const chainRoot = (children: readonly FakeNode[]): ParentNode => {
    for (const [index, child] of children.entries()) {
      child.nextSibling = children[index + 1] ?? null;
    }
    return { nodeType: 11, firstChild: children[0] ?? null } as unknown as ParentNode;
  };
  const markedStyle = {
    ...elementDouble({ [STATIC_STYLES_MARKER]: '' }, 'STYLE'),
    nextSibling: null,
  } as unknown as FakeNode;
  const markedLink = {
    ...elementDouble({ rel: 'stylesheet', [STATIC_STYLES_MARKER]: '' }, 'LINK'),
    nextSibling: null,
  } as unknown as FakeNode;
  const container = {
    nodeType: 1,
    nodeName: 'DIV',
    hasAttribute: () => false,
    firstChild: markedStyle,
    nextSibling: null,
  } as unknown as FakeNode;
  expect(hasMarkedInlineStyleNode(chainRoot([markedStyle]))).toBe(true);
  expect(hasMarkedInlineStyleNode(chainRoot([markedLink]))).toBe(false);
  expect(hasMarkedInlineStyleNode(chainRoot([container]))).toBe(false);
  expect(hasMarkedInlineStyleNode(chainRoot([markedLink, markedStyle]))).toBe(true);
});

test('the style-adoption guard is the consumer of writer shape + resource identity', () => {
  // The adoption guard asks the canonical reader for the node set, then the
  // S-C1.1 identity rule for the href match: the writer's tag is delivered and
  // never adopted twice, a different href is not delivered.
  const target = {
    adoptedStyleSheets: [] as unknown[],
    querySelectorAll: (selector: string) => {
      expect(selector, 'the adoption guard consumes the owner selector').toBe(
        MARKED_STYLE_LINK_SELECTOR,
      );
      return [elementFromCanonicalTag(formatMarkedStyleLinkTag('/client/assets/a.css'))];
    },
  } as unknown as ShadowRoot;
  const delivered = {
    cssRules: [],
    replaceSync: () => {},
    [STYLE_SHEET_URL]: '/client/assets/a.css',
  } as StyleSheetLike;
  adoptStyles(target, [delivered]);
  expect(target.adoptedStyleSheets).toEqual([]);

  const foreign = {
    cssRules: [],
    replaceSync: () => {},
    [STYLE_SHEET_URL]: '/client/assets/b.css',
  } as StyleSheetLike;
  adoptStyles(target, [foreign]);
  expect(target.adoptedStyleSheets).toEqual([foreign]);
});

test('the static-sibling parser and the generated claim consume the shared predicate', () => {
  const parserSource = readFileSync(
    new URL('../../src/internal/compiled/runtime/static-sibling-ranges-parse.ts', import.meta.url),
    'utf8',
  );
  expect(parserSource).toContain('isMarkedStyleDeliveryNode(');
  expect(parserSource).not.toContain('STATIC_STYLES_MARKER');
  expect(parserSource).not.toContain("nodeName !== 'LINK'");

  const claimSource = readFileSync(
    new URL(
      '../../../compiler/src/internal/compiler/semantic-ir/generated-leaf/claim-emission.ts',
      import.meta.url,
    ),
    'utf8',
  );
  expect(claimSource).toContain("state.helpers.use('isMarkedStyleDeliveryNode')");
  expect(claimSource).not.toContain('STATIC_STYLES_MARKER');
});

test('the resource-identity rule has exactly one consumer: the adoption guard', () => {
  // `style-identity.ts` owns the identity comparison; `open-element-theme.ts`'s
  // `sheetDeliveredByLink` is its one consumer. If a future claim/parser starts
  // calling it, this guard reds and the ownership doc must be updated with it.
  const elementSrc = fileURLToPath(new URL('../../src/', import.meta.url));
  const consumers = readdirSync(elementSrc, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.ts'))
    .filter((file) => !file.endsWith('style-identity.ts'))
    .filter((file) =>
      readFileSync(join(elementSrc, file), 'utf8').includes('isExpectedStyleResource('),
    )
    .map((file) => file.replaceAll('\\', '/'));
  expect(consumers).toEqual(['open-element-theme.ts']);
});
