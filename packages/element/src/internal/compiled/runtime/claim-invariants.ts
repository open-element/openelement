/**
 * Generated-leaf claim invariants:
 *   1. claim parent, element ancestors and claimed elements are in the HTML namespace;
 *   2. claimed element static attribute seeds match declared order/values after ASCII folding;
 *   3. dynamic-text slots consume matching `oe:t:` / `oe:/t:` comment boundaries;
 *   4. structural mismatches throw `OEIR_LEAF_CLAIM_MISMATCH` (internal wire identity).
 *
 * @module ./claim-invariants.ts
 */

import { frameworkError, OpenElementError } from '@openelement/protocol/errors';
import { DATA_OE_LIGHT } from '@openelement/protocol/part-program';
import { DATA_OE_LIGHT_PROJECTION } from '../generated-element/runtime-only-host-attributes.ts';
import {
  beginClaimNamespacePass,
  endClaimNamespacePass,
  isClaimNamespacePassActive,
  isVerifiedHtmlElement,
  markVerifiedHtmlElement,
  markVerifiedHtmlElementChain,
} from './claim-pass.ts';

export { beginClaimNamespacePass, endClaimNamespacePass };
import { LIST_KEY_UNSUPPORTED } from './list-key.ts';
import {
  matchesTextSlotMarker,
  parseEachMarker,
  parseWhenMarker,
  readEntryKeyToken,
} from './markers.ts';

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
function locatedDetail(detail: string, origin: ClaimOrigin | undefined): string {
  return origin === undefined
    ? detail
    : `${detail} (authored ${origin.file}:${origin.line}:${origin.column})`;
}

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
  detail: string,
  origin?: ClaimOrigin,
): OpenElementError {
  return frameworkError(code, locatedDetail(detail, origin), { phase: 'csr' });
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
export function leafClaimMismatch(detail: string, origin?: ClaimOrigin): OpenElementError {
  return new OpenElementError(`${LEAF_CLAIM_MISMATCH}: ${locatedDetail(detail, origin)}`, {
    code: LEAF_CLAIM_MISMATCH,
    phase: 'csr',
    severity: 'error',
    recoverable: false,
  });
}

/**
 * HTML ASCII case folding (`A-Z` -> `a-z`) with a zero-allocation fast path
 * when `value` contains no uppercase ASCII letters (true for 99.99% of live DOM
 * HTML attribute and element local names).
 */
export function asciiLower(value: string): string {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 65 && code <= 90) {
      let folded = value.slice(0, index) + String.fromCharCode(code + 32);
      for (let rest = index + 1; rest < value.length; rest += 1) {
        const next = value.charCodeAt(rest);
        folded += next >= 65 && next <= 90 ? String.fromCharCode(next + 32) : value[rest]!;
      }
      return folded;
    }
  }
  return value;
}

function matchesDynamicName(lowerName: string, dynamicNames: readonly string[]): boolean {
  for (let index = 0; index < dynamicNames.length; index += 1) {
    if (asciiLower(dynamicNames[index]!) === lowerName) return true;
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
): string | null {
  const { attributes } = element;
  if (declared.length === 0 && dynamicNames.length === 0) {
    return attributes.length === 0
      ? null
      : `static attribute seed count is ${attributes.length}, declared 0`;
  }
  if (dynamicNames.length === 0) {
    if (attributes.length !== declared.length) {
      return `static attribute seed count is ${attributes.length}, declared ${declared.length}`;
    }
    for (let index = 0; index < declared.length; index += 1) {
      const actual = attributes.item(index);
      const expected = declared[index];
      if (actual === null) break;
      if (expected === undefined) return 'static attribute seed is shorter than declared';
      const actualName = asciiLower(actual.name);
      const expectedName = asciiLower(expected.name);
      if (actualName !== expectedName) {
        return `static attribute ${expectedName} is out of order (found ${actualName})`;
      }
      if (actual.value !== expected.value) {
        return `static attribute ${expectedName} has value ${describe(actual.value)}, declared ${describe(expected.value)}`;
      }
      if (index + 1 === declared.length) return null;
    }
  }
  let liveCount = 0;
  let firstMismatch: string | null = null;
  for (let index = 0; index < attributes.length; index += 1) {
    const attribute = attributes.item(index);
    if (attribute === null) continue;
    const actualName = asciiLower(attribute.name);
    if (dynamicNames.length > 0 && matchesDynamicName(actualName, dynamicNames)) continue;
    if (firstMismatch === null && liveCount < declared.length) {
      const expected = declared[liveCount];
      if (expected === undefined) {
        firstMismatch = 'static attribute seed is shorter than declared';
      } else {
        const expectedName = asciiLower(expected.name);
        if (actualName !== expectedName) {
          firstMismatch = `static attribute ${expectedName} is out of order (found ${actualName})`;
        } else if (attribute.value !== expected.value) {
          firstMismatch = `static attribute ${expectedName} has value ${describe(attribute.value)}, declared ${describe(expected.value)}`;
        }
      }
    }
    liveCount += 1;
  }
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
): void {
  const reason = staticAttributeSeedMismatch(element, declared, dynamicNames);
  if (reason !== null) throw leafClaimMismatch(`${reason} at ${where}`, origin);
}

/**
 * True when a nested custom-element host owns its light subtree (`data-oe-light`).
 * Refuses unsupported cross-owner projected light content (`data-oe-light-projected`).
 */
export function isExpandedLightRootHost(element: Element): boolean {
  if (element.hasAttribute(DATA_OE_LIGHT_PROJECTION)) {
    throw leafRuntimeError(
      'OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION',
      'caller content under a generated light root cannot be claimed interactively because the projected nodes cross parent and child ownership; use a shadow-root child with native slots or keep this composition non-interactive',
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

/**
 * The generated dynamic-text claim consumes one expected boundary marker at the
 * current position. It is a one-position check, not a protocol interpreter:
 * there is no scan, no descriptor table and no recovery path.
 *
 * A missing/mistyped/foreign marker fails closed with the same internal
 * `OEIR_LEAF_CLAIM_MISMATCH` identity the rest of the leaf claim uses. The
 * comment's text is never echoed into the error: it may be arbitrary page
 * content and is not useful to the caller.
 */
export function assertTextSlotMarker(
  node: Node | null | undefined,
  ordinal: number,
  end: boolean,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (
    node != null &&
    node.nodeType === 8 &&
    matchesTextSlotMarker((node as Comment).nodeValue, ordinal, end)
  ) {
    return;
  }
  const position = end ? 'end' : 'start';
  if (node == null) {
    throw leafClaimMismatch(`text boundary ${position} is missing at ${where}`, origin);
  }
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`text boundary ${position} at ${where} is not a comment`, origin);
  }
  throw leafClaimMismatch(
    `text boundary ${position} at ${where} does not match ordinal ${ordinal}`,
    origin,
  );
}

/**
 * The condition anchor/end are fixed markers, not a scan. A missing, foreign or
 * swapped comment fails closed with the same internal leaf-claim identity. The
 * condition has no branch id: the branch identity is the client branch
 * template's structure, static attribute seed, values and slot ordinals, all
 * checked by the ordinary claim walk.
 */
export function isWhenEndMarker(node: Node | null | undefined): boolean {
  return (
    node != null && node.nodeType === 8 && parseWhenMarker((node as Comment).nodeValue) === 'end'
  );
}

export function assertWhenAnchor(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node == null) {
    throw leafClaimMismatch(`condition anchor is missing at ${where}`, origin);
  }
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`condition anchor at ${where} is not a comment`, origin);
  }
  if (parseWhenMarker((node as Comment).nodeValue) !== 'start') {
    throw leafClaimMismatch(`condition anchor at ${where} does not match`, origin);
  }
}

export function assertWhenEndMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node == null) {
    throw leafClaimMismatch(`condition end is missing at ${where}`, origin);
  }
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`condition end at ${where} is not a comment`, origin);
  }
  if (parseWhenMarker((node as Comment).nodeValue) !== 'end') {
    throw leafClaimMismatch(`condition end at ${where} does not match`, origin);
  }
}

/**
 * The list anchor/end are fixed markers checked at one position. No scan, no
 * ordinal, no per-entry end marker. A missing, foreign or swapped comment fails
 * closed with the internal leaf mismatch identity.
 *
 * This is a check of the parsed DOM only. A raw-byte truncation that the HTML
 * parser repairs into the same legal comment node (for example `<!--oe:/each`
 * at EOF) is structurally indistinguishable from the producer's document here;
 * original-byte/transport completeness belongs to the HTTP/build boundary and
 * is not claimed by this check. No document/root sentinel is added.
 */
export function assertEachAnchor(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node == null) {
    throw leafClaimMismatch(`list anchor is missing at ${where}`, origin);
  }
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`list anchor at ${where} is not a comment`, origin);
  }
  if (parseEachMarker((node as Comment).nodeValue) !== 'start') {
    throw leafClaimMismatch(`list anchor at ${where} does not match`, origin);
  }
}

export function assertEachEndMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node == null) {
    throw leafClaimMismatch(`list end is missing at ${where}`, origin);
  }
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`list end at ${where} is not a comment`, origin);
  }
  if (parseEachMarker((node as Comment).nodeValue) !== 'end') {
    throw leafClaimMismatch(`list end at ${where} does not match`, origin);
  }
}

/** `true` exactly when the node is the list-level closing marker. */
export function isEachEndMarker(node: Node | null | undefined): boolean {
  return (
    node != null && node.nodeType === 8 && parseEachMarker((node as Comment).nodeValue) === 'end'
  );
}

/**
 * Read one entry-key marker at the current position. The comment must parse as
 * `oe:k:<canonical token>`; the mount-only `u` payload is an explicit mismatch
 * (`unsupported entry key kind`), never silently adopted. The token is returned
 * as a string and never decoded.
 */
export function readEntryKeyMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): string {
  if (node == null) {
    throw leafClaimMismatch(`entry key marker is missing at ${where}`, origin);
  }
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`entry key marker at ${where} is not a comment`, origin);
  }
  const token = readEntryKeyToken((node as Comment).nodeValue);
  if (token === null) {
    throw leafClaimMismatch(`entry key marker at ${where} does not match`, origin);
  }
  if (token === LIST_KEY_UNSUPPORTED) {
    throw leafClaimMismatch(`unsupported entry key kind at ${where}`, origin);
  }
  return token;
}

/**
 * Server/client entry-seed comparison: S1 unsupported client primitive, S2 wire
 * occurrence excess, S3 wire key absent on client. Reorders are matched by token.
 */
export function entrySeedMismatch(
  wireTokens: readonly string[],
  clientTokens: readonly (string | null)[],
): string | null {
  if (wireTokens.length <= clientTokens.length) {
    let prefixMatches = true;
    for (let index = 0; index < wireTokens.length; index += 1) {
      const wireToken = wireTokens[index];
      if (wireToken === null || wireToken !== clientTokens[index]) {
        prefixMatches = false;
        break;
      }
    }
    if (prefixMatches) {
      for (let index = wireTokens.length; index < clientTokens.length; index += 1) {
        if (clientTokens[index] === null) return 'client entry key is not a supported primitive';
      }
      return null;
    }
  }
  const clientCounts = new Map<string, number>();
  for (let index = 0; index < clientTokens.length; index += 1) {
    const token = clientTokens[index];
    if (token === null) return 'client entry key is not a supported primitive';
    clientCounts.set(token, (clientCounts.get(token) ?? 0) + 1);
  }
  const wireCounts = new Map<string, number>();
  for (let index = 0; index < wireTokens.length; index += 1) {
    const token = wireTokens[index]!;
    wireCounts.set(token, (wireCounts.get(token) ?? 0) + 1);
  }
  for (const [token, wireCount] of wireCounts) {
    const clientCount = clientCounts.get(token) ?? 0;
    if (clientCount === 0) return 'server entry key has no client item';
    if (wireCount > clientCount) {
      return `server entry key ${token} occurs ${wireCount} times, client has ${clientCount}`;
    }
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
  const start = isClaimParentShadowRoot(node) ? node.host : node;
  const passActive = isClaimNamespacePassActive();
  if (passActive && start !== null && isVerifiedHtmlElement(start as Element)) {
    return;
  }
  let reason = elementHtmlNamespaceViolation(start);
  if (reason === null && start !== null) {
    if (passActive) {
      const startElement = start as Element;
      const immediateParent = startElement.parentNode;
      if (
        immediateParent !== null &&
        immediateParent.nodeType === 1 &&
        isVerifiedHtmlElement(immediateParent as Element)
      ) {
        markVerifiedHtmlElement(startElement);
        return;
      }
      const walked: Element[] = [startElement];
      let current: Node | null = immediateParent;
      while (current !== null && reason === null) {
        if (current.nodeType === 1) {
          const ancestor = current as Element;
          if (isVerifiedHtmlElement(ancestor)) break;
          reason = elementHtmlNamespaceViolation(ancestor);
          if (reason === null) walked.push(ancestor);
        }
        current = composedParent(current);
      }
      if (reason === null) {
        markVerifiedHtmlElementChain(walked, startElement);
        return;
      }
    } else {
      let current: Node | null = start;
      while (current !== null && reason === null) {
        current = composedParent(current);
        if (current?.nodeType === 1) reason = elementHtmlNamespaceViolation(current);
      }
    }
  }
  if (reason !== null) {
    throw leafClaimMismatch(`non-HTML namespace at ${where} (${reason})`, origin);
  }
}
