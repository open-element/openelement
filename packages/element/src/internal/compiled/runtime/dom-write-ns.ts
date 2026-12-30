/** Foreign-namespace claim helper (SVG / MathML / recipe namespace codes). */
import { assertElementInNamespace, HTML_NAMESPACE, leafClaimMismatch } from './claim-invariants.ts';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

export function claimElementNs(
  cursor: { node: Node | null },
  tag: string,
  where: string,
  empty: boolean | number,
  ns: number,
): Element {
  const el = cursor.node;
  if (el == null) throw leafClaimMismatch(`missing node at ${where}`);
  cursor.node = el.nextSibling;
  if (
    el.nodeType !== 1 ||
    (ns === 1
      ? (el as Element).localName
      : String((el as Element).localName || (el as Element).tagName || '').toLowerCase()) !== tag
  ) {
    throw leafClaimMismatch(`expected element '${tag}' at ${where}`);
  }
  if (ns) {
    assertElementInNamespace(el as Element, ns === 2 ? HTML_NAMESPACE : SVG_NAMESPACE, where);
  }
  if (empty && el.firstChild !== null) throw leafClaimMismatch(`extra node at ${where}`);
  return el as Element;
}
