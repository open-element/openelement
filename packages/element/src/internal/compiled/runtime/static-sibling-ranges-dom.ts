/**
 * The static-sibling directory's DOM admission primitives: the shared range
 * error identity, the child-list helpers, the HTML-namespace/restricted-context
 * predicate and its ASCII fold.
 *
 * Split out of `static-sibling-ranges.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim. This module
 * imports no sibling module in the family, so the parser and the claim state
 * machine can share it without a cycle.
 */
import {
  raiseFrameworkError,
  RUNTIME_MESSAGES_ENABLED,
  RuntimeErrorCode,
} from '@openelement/protocol/errors';
import { HTML_NAMESPACE } from './claim-invariants.ts';

/**
 * The directory parent is an HTML element or a real ShadowRoot. A bare
 * `DocumentFragment` is not a claim parent: it has no HTML host and no shadow
 * root platform surface.
 */
export type StaticSiblingDirectoryParent = Element | ShadowRoot;

/**
 * HTML parsing contexts this static subset does not own. The names are the
 * table, select, and template families plus `svg` and `math`. ASCII case is
 * folded because a shim can keep the source spelling; a canonical HTML
 * `localName` is already lowercase. This set is not the stream-frame deny
 * list and it is not an HTML parser.
 */
const RESTRICTED_HTML_LOCAL_NAMES = new Set([
  'table',
  'caption',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'select',
  'optgroup',
  'option',
  'template',
  'svg',
  'math',
]);

export function fail(source: string, detail: string): never {
  const where = `[compiled-runtime] ${source}`;
  raiseFrameworkError(
    'csr',
    RuntimeErrorCode.STATIC_RANGE_MISMATCH,
    RUNTIME_MESSAGES_ENABLED
      ? `${where}: ${detail}`
      : `${where}: ${RuntimeErrorCode.STATIC_RANGE_MISMATCH}`,
  );
}

export function childAt(list: NodeListOf<ChildNode>, index: number): Node | null {
  if (typeof list.item === 'function') return list.item(index);
  return list[index] ?? null;
}

export function childrenOf(parent: Node): Node[] {
  const list = parent.childNodes;
  const nodes: Node[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const child = childAt(list, index);
    if (child) nodes.push(child);
  }
  return nodes;
}

function asciiLower(value: string): string {
  let folded = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    folded += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : value[index];
  }
  return folded;
}

/**
 * Admitted only when `namespaceURI` is the HTML namespace. `null` and every
 * other namespace are refused. The restricted local-name set is unchanged.
 * Returns the rejection detail, or `null` when the element is admitted.
 */
export function elementRejection(element: Element): string | null {
  const namespace = element.namespaceURI;
  if (namespace !== HTML_NAMESPACE) {
    return `non-HTML namespace ${JSON.stringify(namespace)} on ${JSON.stringify(element.localName)}`;
  }
  const localName = typeof element.localName === 'string' ? element.localName : '';
  if (RESTRICTED_HTML_LOCAL_NAMES.has(asciiLower(localName))) {
    return `restricted element ${JSON.stringify(localName)}`;
  }
  return null;
}
