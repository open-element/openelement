/**
 * Generated-leaf claim invariants:
 *   1. claim parent, element ancestors and claimed elements are in the HTML namespace;
 *   2. claimed element static attribute seeds match declared order/values after ASCII folding;
 *   3. structural mismatches throw `OEIR_LEAF_CLAIM_MISMATCH` (internal wire identity).
 *
 * @module ./claim-invariants.ts
 */

import {
  frameworkError,
  RUNTIME_MESSAGES_ENABLED,
  type OpenElementError,
} from '@openelement/protocol/errors';
import { DATA_OE_LIGHT } from '@openelement/protocol/part-program';
import { DATA_OE_LIGHT_PROJECTION } from '../generated-element/runtime-only-host-attributes.ts';
import {
  beginClaimNamespacePass,
  endClaimNamespacePass,
  isClaimNamespacePassActive,
  isVerifiedHtmlElement,
  markVerifiedHtmlElement,
} from './claim-pass.ts';

export { beginClaimNamespacePass, endClaimNamespacePass };

/** The HTML namespace. Every claimed element must be in it. */
export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/**
 * Internal identity of a generated-leaf structural mismatch. The value is the
 * long-standing wire string; it is not `OE_RUNTIME_STATIC_RANGE_MISMATCH` and
 * it is not part of the exported code catalogue.
 */
export const LEAF_CLAIM_MISMATCH = 'OEIR_LEAF_CLAIM_MISMATCH';

/** One declared static attribute, already authored order. */
export interface DeclaredStaticAttribute {
  readonly name: string;
  readonly value: string;
}

/**
 * Compile-time authored origin of a generated-leaf mismatch. The generated
 * call passes literals next to the existing marker/`where` strings; the
 * runtime never parses a source map. `line` and `column` are the authored,
 * 1-based source positions.
 *
 * This is internal to the compiled runtime, not part of
 * `@openelement/protocol` and not a public entry point.
 */
export interface ClaimOrigin {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

/**
 * Append the authored location to an existing detail, or leave it untouched
 * when the caller has no compile-time origin. `file` is used as-is: no path
 * normalization and no escaping beyond the message itself.
 */
function describe(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * The ONE coded-error constructor for generated-leaf runtime failures that are
 * not structural claim mismatches (currently the event/ref invalid-callable
 * guard). The code is an internal identity (`OEIR_...`), never a public
 * catalogue member; `locatedDetail` is the one origin formatter and the phase
 * is always \`csr\` for these client-only attachment guards.
 */
export function leafRuntimeError(
  code: string,
  detail: string = code,
  origin?: ClaimOrigin,
): OpenElementError {
  return frameworkError(
    code,
    origin !== undefined && RUNTIME_MESSAGES_ENABLED
      ? `${detail} (authored ${origin.file}:${origin.line}:${origin.column})`
      : detail,
    { phase: 'csr' },
  );
}

/**
 * The one way a generated-leaf claim reports a mismatch. Generated modules
 * call this instead of constructing the error and its options themselves, so
 * the code, phase and recoverability live here too.
 *
 * The optional `origin` only appends ` (authored file:line:column)` to the
 * message. The code, phase, severity, recoverability and the existing DOM path
 * in `detail` are unchanged, and no structured position field is added to the
 * error.
 */
export interface ClaimMismatchInfo {
  readonly kind: 'element-tag' | 'other';
  readonly expectedTag?: string;
  readonly where?: string;
}

export function getClaimMismatchInfo(error: unknown): ClaimMismatchInfo | undefined {
  if (
    typeof error !== 'object' ||
    error === null ||
    (error as { code?: unknown }).code !== LEAF_CLAIM_MISMATCH
  ) {
    return undefined;
  }
  const message = (error as { message?: unknown }).message;
  if (typeof message !== 'string') return { kind: 'other' };
  const text = message.startsWith(`${LEAF_CLAIM_MISMATCH}: `)
    ? message.slice(LEAF_CLAIM_MISMATCH.length + 2)
    : message;
  const elementTag = /^expected element '([^']+)' at (\/\S+?)(?: \(authored .*\))?$/.exec(text);
  return elementTag === null
    ? { kind: 'other' }
    : { kind: 'element-tag', expectedTag: elementTag[1]!, where: elementTag[2]! };
}

export function leafClaimMismatch(detail: string, origin?: ClaimOrigin): OpenElementError {
  const located =
    origin !== undefined && RUNTIME_MESSAGES_ENABLED
      ? `${detail} (authored ${origin.file}:${origin.line}:${origin.column})`
      : detail;
  return frameworkError(LEAF_CLAIM_MISMATCH, LEAF_CLAIM_MISMATCH + ': ' + located, {
    phase: 'csr',
  });
}

/** Fold ASCII runs only. Keep ordinary lowercase DOM names on the fast path. */
export function asciiLower(value: string): string {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 65 && code <= 90) return value.replace(/[A-Z]+/g, (part) => part.toLowerCase());
  }
  return value;
}

function matchesDynamicName(actual: string, dynamicNames: readonly string[]): boolean {
  for (let index = 0; index < dynamicNames.length; index += 1) {
    const name = dynamicNames[index]!;
    // ASCII case folding preserves length. Most names need no folding on either side.
    if (
      name === actual ||
      (name.length === actual.length && asciiLower(name) === asciiLower(actual))
    )
      return true;
  }
  return false;
}

/**
 * The live static attribute seed: the element's attributes with the names the
 * claim writes itself (dynamic slots) removed. Names are HTML-ASCII-case folded
 * because the DOM exposes HTML attribute names lowercased.
 */
export function liveStaticAttributeSeed(
  element: Element,
  dynamicNames: readonly string[],
): { name: string; value: string }[] {
  const { attributes } = element;
  const live: { name: string; value: string }[] = [];
  for (let index = 0; index < attributes.length; index += 1) {
    const attribute = attributes.item(index);
    if (attribute === null) continue;
    const name = asciiLower(attribute.name);
    if (matchesDynamicName(name, dynamicNames)) continue;
    live.push({ name, value: attribute.value });
  }
  return live;
}

/**
 * `null` when the element's static attribute seed equals `declared` in name,
 * value and order; otherwise a human-readable reason. Names are compared after
 * HTML ASCII case folding; values stay exact. Attributes the caller owns
 * dynamically are excluded by `dynamicNames` in-place with zero allocations.
 */
export function staticAttributeSeedMismatch(
  element: Element,
  declared: readonly DeclaredStaticAttribute[],
  dynamicNames: readonly string[] = [],
  retained?: readonly Node[] | null,
): string | null {
  const { attributes } = element;
  const count = attributes.length;
  const fixed = dynamicNames.length === 0;
  if (fixed && count !== declared.length && !retained) {
    return `static attribute seed count is ${count}, declared ${declared.length}`;
  }
  let liveCount = 0;
  let firstMismatch: string | null = null;
  for (let index = 0; index < count; index += 1) {
    const attribute = attributes.item(index);
    if (attribute === null) continue;
    const name = attribute.name;
    if (!fixed && matchesDynamicName(name, dynamicNames)) continue;
    if (firstMismatch === null && liveCount < declared.length) {
      const expected = declared[liveCount];
      if (expected === undefined) {
        firstMismatch = 'static attribute seed is shorter than declared';
      } else if (name !== expected.name || attribute.value !== expected.value) {
        const actualName = asciiLower(name);
        const expectedName = asciiLower(expected.name);
        if (actualName !== expectedName) {
          firstMismatch = `static attribute ${expectedName} is out of order (found ${actualName})`;
        } else if (attribute.value !== expected.value) {
          firstMismatch = `static attribute ${expectedName} has value ${describe(attribute.value)}, declared ${describe(expected.value)}`;
        }
      }
    }
    if (fixed && firstMismatch !== null) return firstMismatch;
    liveCount += 1;
  }
  // A listener can append attributes after activation. Only accept a suffix
  // under retained roots, after checking the full authored seed in order.
  if (
    liveCount > declared.length &&
    firstMismatch === null &&
    retained?.some((root) => root.contains(element))
  )
    return null;
  if (liveCount !== declared.length) {
    return `static attribute seed count is ${liveCount}, declared ${declared.length}`;
  }
  return firstMismatch;
}

/**
 * Throw the catalogued leaf mismatch when the static attribute seed differs.
 * `origin` is the owning element's authored position, when the emitted claim
 * has one.
 */
export function assertStaticAttributeSeed(
  element: Element,
  declared: readonly DeclaredStaticAttribute[],
  where: string,
  dynamicNames: readonly string[] = [],
  origin?: ClaimOrigin,
  retained?: readonly Node[] | null,
): void {
  if (!RUNTIME_MESSAGES_ENABLED) return;
  const reason = staticAttributeSeedMismatch(element, declared, dynamicNames, retained);
  if (reason !== null) throw leafClaimMismatch(`${reason} at ${where}`, origin);
}

/**
 * True when a nested custom-element host owns its light subtree (`data-oe-light`).
 * Refuses unsupported cross-owner projected light content (`data-oe-light-projected`).
 */
export function isExpandedLightRootHost(element: Element): boolean {
  if (element.hasAttribute(DATA_OE_LIGHT_PROJECTION)) {
    const code = 'OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION';
    throw frameworkError(
      code,
      RUNTIME_MESSAGES_ENABLED
        ? 'caller content under a generated light root cannot be claimed interactively because the projected nodes cross parent and child ownership; use a shadow-root child with native slots or keep this composition non-interactive'
        : code,
      { phase: 'csr' },
    );
  }
  return element.hasAttribute(DATA_OE_LIGHT);
}

/** Native `ShadowRoot.prototype.host` brand check; unforgeable across realms. */
let shadowRootHostGetter: (() => unknown) | null | undefined;

function getShadowRootHostGetter(): (() => unknown) | null {
  if (shadowRootHostGetter === undefined) {
    shadowRootHostGetter =
      typeof ShadowRoot === 'undefined'
        ? null
        : (Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'host')?.get ?? null);
  }
  return shadowRootHostGetter;
}

/** True only when `node` is a real platform `ShadowRoot` (never a bare `DocumentFragment`). */
export function isClaimParentShadowRoot(node: Node | null): node is ShadowRoot {
  if (node === null || node.nodeType !== 11) return false;
  const getter = getShadowRootHostGetter();
  if (getter === null) return false;
  try {
    const host = Reflect.apply(getter, node, []) as Node | null;
    return host !== null && host.nodeType === 1;
  } catch {
    // A non-ShadowRoot throws the native brand error: fail closed.
    return false;
  }
}

/**
 * `null` when the node is an HTML element; otherwise a reason. Text and
 * comment nodes are not element-namespace failures.
 */
export function elementHtmlNamespaceViolation(node: Node | null): string | null {
  if (node === null) return 'no node';
  if (node.nodeType !== 1) return 'not an element';
  const element = node as Element;
  if (element.namespaceURI !== HTML_NAMESPACE) {
    return `non-HTML namespace ${describe(element.namespaceURI)} on ${describe(element.localName ?? element.nodeName)}`;
  }
  return null;
}

/** Shadow-including ancestor step (R7): crosses real `ShadowRoot`s via `.host`. */
function composedParent(node: Node): Node | null {
  const parent = node.parentNode;
  if (parent !== null) return parent;
  return isClaimParentShadowRoot(node) ? node.host : null;
}

/** Own-element namespace invariant for claimed SVG subtrees and `foreignObject` children. */
export function assertElementInNamespace(
  node: Node | null,
  namespace: string,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node === null || node.nodeType !== 1) {
    throw leafClaimMismatch(`missing element at ${where}`, origin);
  }
  const element = node as Element;
  if (element.namespaceURI !== namespace) {
    throw leafClaimMismatch(
      `wrong namespace at ${where} (${describe(element.namespaceURI)} on ` +
        `${describe(element.localName ?? element.nodeName)})`,
      origin,
    );
  }
}

export function assertElementInHtmlNamespace(
  node: Node | null,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (!RUNTIME_MESSAGES_ENABLED) return;
  const start = isClaimParentShadowRoot(node) ? node.host : node;
  const active = isClaimNamespacePassActive();
  if (active && start && isVerifiedHtmlElement(start as Element)) return;
  let reason = elementHtmlNamespaceViolation(start);
  let ancestors: Element[] | undefined;
  if (start && reason === null) {
    for (let current = composedParent(start); current; current = composedParent(current)) {
      if (current.nodeType !== 1) continue;
      const ancestor = current as Element;
      if (active && isVerifiedHtmlElement(ancestor)) break;
      reason = elementHtmlNamespaceViolation(ancestor);
      if (reason !== null) break;
      if (active) (ancestors ??= []).push(ancestor);
    }
    // Publish only complete chains. A verified parent needs no temporary array.
    if (active && reason === null) {
      if (ancestors) for (const ancestor of ancestors) markVerifiedHtmlElement(ancestor);
      markVerifiedHtmlElement(start as Element);
    }
  }
  if (reason !== null) {
    throw leafClaimMismatch(`non-HTML namespace at ${where} (${reason})`, origin);
  }
}
