/**
 * The canonical marked-stylesheet-link owner (M09-2e / #1803; S1-05).
 *
 * ONE spelling of the marked style delivery node — the WRITER for the class
 * serializer, the public runtime and the generated-element DSD producer, and
 * the READER rule for every consumer that must recognize the delivery node it
 * wrote: the style-adoption guard, the static-sibling directory parser and the
 * emitted Strict Claim prefix walk. One shape, one spelling, one predicate: a
 * reader that re-derives `nodeName === "LINK"` (or any other half of the shape)
 * is a second rule and a second defect surface.
 *
 * The canonical external delivery is `<link rel="stylesheet"
 * data-oe-static-styles>`. A site build may inline the same thin sheet as
 * `<style data-oe-static-styles>` inside the DSD template; both forms carry the
 * SAME marker and are the same borrowed-markup prefix for the claim walk and
 * directory parser. Link-specific consumers (the adoption guard's href
 * identity) keep using the link-only predicate.
 *
 * The resource-IDENTITY question ("is this href the resource the build
 * declared?") is a different rule and lives in `style-identity.ts`; the claim
 * walk only steps over borrowed server DOM, so it needs this shape rule, never
 * the identity comparison.
 *
 * Browser-safe: no server module, no Node built-in. A malformed href fails
 * closed instead of reaching markup.
 */

import { STATIC_STYLES_MARKER } from '@openelement/protocol/part-program';
import { formatMarkedStyleLinkTag, isComponentStyleHref } from '../core/html-escape.ts';
import { CompiledProgramValidationError } from './runtime/values.ts';

/** The marked `<link>` tags for a set of component stylesheet URLs. */
export function serializeStyleLinks(links: readonly string[] | undefined): string {
  if (!links || links.length === 0) return '';
  let markup = '';
  for (const href of links) {
    if (!isComponentStyleHref(href)) {
      throw new CompiledProgramValidationError(
        'styleLinks',
        `component stylesheet href must be a site-absolute path or an absolute http(s) URL, got ${JSON.stringify(href)}`,
      );
    }
    markup += formatMarkedStyleLinkTag(href);
  }
  return markup;
}

/**
 * Escape text embedded in a `<style>` raw-text element. Only the end-tag
 * opener (`</style`, ASCII case-insensitive, followed by any delimiter) can
 * terminate the element; inserting a CSS backslash before the slash keeps the
 * HTML tokenizer inside the raw text while CSS decodes the escaped slash back
 * to `/`.
 */
function escapeStyleText(css: string): string {
  return css.replace(/<\/(style)/gi, '<\\/$1');
}

/**
 * The marked inline `<style data-oe-static-styles>` nodes for a set of
 * standalone stylesheet texts. Used by the DSD host producer so an SSR shadow
 * root paints before JavaScript and the claim's borrowed-style prefix walk
 * recognizes the delivery node through the same marker as external links.
 */
export function serializeInlineStyles(styles: readonly string[] | undefined): string {
  if (!styles || styles.length === 0) return '';
  let markup = '';
  for (const [index, css] of styles.entries()) {
    if (typeof css !== 'string') {
      throw new CompiledProgramValidationError(
        'inlineStyles',
        `inlineStyles[${index}] must be a CSS string`,
      );
    }
    markup += `<style ${STATIC_STYLES_MARKER}>${escapeStyleText(css)}</style>`;
  }
  return markup;
}

/**
 * The canonical marked-stylesheet-link shape, as a CSS selector. Built from the
 * SAME marker the writer stamps, so a reader cannot disagree with the writer
 * about which attribute marks a delivery node.
 */
export const MARKED_STYLE_LINK_SELECTOR: string = `link[${STATIC_STYLES_MARKER}][rel="stylesheet"]`;

/**
 * True when the element IS the canonical marked stylesheet link the writer
 * emits: an HTML `LINK` node, `rel="stylesheet"`, carrying the static-styles
 * marker. Any one of the three missing is NOT the delivery node — a marked
 * non-link, an unmarked link and a marked link with a foreign relation are all
 * structural mismatches, never "close enough".
 */
export function isMarkedStyleLinkElement(element: Element): boolean {
  return (
    element.nodeName === 'LINK' &&
    element.getAttribute('rel') === 'stylesheet' &&
    element.hasAttribute(STATIC_STYLES_MARKER)
  );
}

/**
 * The node form of {@linkcode isMarkedStyleLinkElement}, for the DOM walks that
 * step over the borrowed prefix (the emitted claim and the static-sibling
 * directory parser). Takes a `Node` so callers never have to narrow by hand.
 */
export function isMarkedStyleLinkNode(node: Node | null): node is Element {
  return node !== null && node.nodeType === 1 && isMarkedStyleLinkElement(node as Element);
}

/**
 * True when the node is a marked style DELIVERY node: either the canonical
 * external link or an inline `<style data-oe-static-styles>` carrying the same
 * site-local thin sheet. Both are borrowed server markup before authored
 * content; the claim walk and directory parser step over them without adopting
 * or rewriting them. A marked non-style element or an unmarked style remains a
 * structural mismatch.
 */
export function isMarkedStyleDeliveryNode(node: Node | null): node is Element {
  if (node === null || node.nodeType !== 1) return false;
  const element = node as Element;
  if (!element.hasAttribute(STATIC_STYLES_MARKER)) return false;
  return element.nodeName === 'STYLE' || isMarkedStyleLinkElement(element);
}

/**
 * Every canonical marked stylesheet link under a root, in document order. The
 * selector is only a prefilter derived from the same constants; the ONE
 * predicate above is the authority for what counts, so a selector feature
 * (namespace, attribute-value case) can never widen the rule.
 */
export function findMarkedStyleLinks(root: ParentNode): readonly Element[] {
  return [...root.querySelectorAll(MARKED_STYLE_LINK_SELECTOR)].filter(isMarkedStyleLinkElement);
}

/** Every canonical marked style delivery node under a root, in document order. */
export function findMarkedStyleDeliveryNodes(root: ParentNode): readonly Element[] {
  return [...root.querySelectorAll(`[${STATIC_STYLES_MARKER}]`)].filter(isMarkedStyleDeliveryNode);
}

/** True when the root already carries a canonical marked style delivery node. */
export function hasMarkedStyleDeliveryNode(root: ParentNode): boolean {
  for (const element of root.querySelectorAll(`[${STATIC_STYLES_MARKER}]`)) {
    if (isMarkedStyleDeliveryNode(element)) return true;
  }
  return false;
}

/**
 * True when the root's OWN direct children already carry a marked inline
 * `<style data-oe-static-styles>` delivery node. Only the template's leading
 * delivery markup counts: a nested authored `<style>` is never the borrowed
 * server delivery prefix.
 */
export function hasMarkedInlineStyleNode(root: ParentNode): boolean {
  for (
    let child: Node | null = (root as Node).firstChild ?? null;
    child !== null;
    child = child.nextSibling ?? null
  ) {
    if (
      child.nodeType === 1 &&
      (child as Element).nodeName === 'STYLE' &&
      (child as Element).hasAttribute(STATIC_STYLES_MARKER)
    ) {
      return true;
    }
  }
  return false;
}
