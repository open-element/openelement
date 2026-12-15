/**
 * Validate the static attributes of a nested custom element during claim.
 *
 * A nested host's live tag carries two attribute families:
 *
 *   1. the attributes the PARENT template authored — the parent's static seed
 *      and its dynamic slots, exactly as for an intrinsic element; and
 *   2. attributes the CHILD's own runtime/serializer manages: the server's
 *      light-root ownership marker, the theme broadcaster's mirror (written at
 *      the child's OWN connect, which under chunked island loading can precede
 *      the parent's upgrade), the child's JSON prop seed — and, for a FOREIGN
 *      third-party host, whatever its own runtime writes on its host at
 *      upgrade.
 *
 * The ownership question decides the rule:
 *
 * - a FRAMEWORK-OWNED host (the server wrote the light-root ownership marker,
 *   or the element's class is a compiled generated element carrying the shell's
 *   `__oeTag`) has a closed runtime-writer set — the ONE
 *   `GENERATED_RUNTIME_ONLY_ATTRIBUTES` fact — so its seed keeps the exact-set
 *   check with those names excluded. An unregistered host, an unavailable
 *   registry, or a registry failure stays on this strict path: server markup
 *   can precede registration, so unknown ownership is not evidence of a
 *   foreign runtime writer;
 * - a REGISTERED FOREIGN host's writer is unknown and unbounded (measured on
 *   the interop corpus: Ionic/Stencil sets `class` and `aria-disabled` on its
 *   own host before the generated page's claim adopts the tree), so only the
 *   attributes the parent authored participate in the seed check: each must
 *   still be present, in authored order, with its exact value, while extra
 *   child-managed attributes are tolerated.
 *
 * Strictness is unchanged for everything the parent did author: a missing or
 * reordered authored static attribute and a wrong value report the same
 * `OEIR_LEAF_CLAIM_MISMATCH` (the message text and its authored-origin suffix
 * are owned by `claim-invariants.ts`).
 *
 * @module ./nested-host-claims.ts
 */

import { DATA_OE_LIGHT } from '@openelement/protocol/part-program';
import { GENERATED_RUNTIME_ONLY_ATTRIBUTES } from '../generated-element/runtime-only-host-attributes.ts';
import {
  asciiLower,
  assertStaticAttributeSeed,
  leafClaimMismatch,
  liveStaticAttributeSeed,
  type ClaimOrigin,
  type DeclaredStaticAttribute,
} from './claim-invariants.ts';

/**
 * `null` when every attribute the PARENT template authored on a foreign nested
 * custom-element host is still present, in authored order, with its exact
 * value; otherwise a human-readable reason.
 *
 * A foreign host's own runtime may write host attributes at upgrade (see the
 * module doc). Those writes are the child's state, not the parent's SSR bytes,
 * so only the authored statics are compared; extra live attributes are
 * tolerated. This is the same ownership split the framework-owned branch above
 * already applies to the framework's own runtime-managed host attributes,
 * widened to the one class of writer the framework cannot enumerate.
 */
function staticAuthoredAttributeSeedMismatch(
  element: Element,
  declared: readonly DeclaredStaticAttribute[],
  dynamicNames: readonly string[] = [],
): string | null {
  const authoredNames = new Set(declared.map(({ name }) => asciiLower(name)));
  const live = liveStaticAttributeSeed(element, dynamicNames).filter(({ name }) =>
    authoredNames.has(name),
  );
  for (const [index, expected] of declared.entries()) {
    const name = asciiLower(expected.name);
    const actual = live[index];
    if (actual?.name !== name) {
      if (actual === undefined || !live.some((attribute) => attribute.name === name)) {
        return `static attribute ${name} is missing from the nested host seed`;
      }
      return `static attribute ${name} is out of order (found ${actual.name})`;
    }
    if (actual.value !== expected.value) {
      return `static attribute ${name} has value ${JSON.stringify(actual.value)}, declared ${JSON.stringify(expected.value)}`;
    }
  }
  return null;
}

type NestedHostOwnership = 'framework' | 'foreign' | 'unknown';

/**
 * Classify a nested host only when the registry provides positive evidence.
 * The server marker and a registered non-empty `__oeTag` identify framework
 * ownership; a registered constructor without that identity is foreign.
 * An unregistered constructor, absent registry, or registry exception remains
 * unknown because a deferred framework class is indistinguishable at claim
 * time and the server's attributes remain authoritative.
 */
function nestedHostOwnership(element: Element): NestedHostOwnership {
  if (element.hasAttribute(DATA_OE_LIGHT)) return 'framework';
  try {
    // A deferred declarative root has a null registry until initialize().
    // Only browsers without the API should consult the document registry.
    const registry =
      element.customElementRegistry === undefined
        ? (element.ownerDocument?.defaultView?.customElements ??
          (typeof customElements === 'undefined' ? undefined : customElements))
        : element.customElementRegistry;
    if (!registry) return 'unknown';
    // Chromium can report the global registry on a reconnected child
    // even though its scoped root and upgraded constructor are unchanged.
    const rootRegistry = (element.getRootNode?.() as ShadowRoot | undefined)?.customElementRegistry;
    const local = rootRegistry && rootRegistry !== registry && rootRegistry.get(element.localName);
    const constructor = (
      local && element instanceof local ? local : registry.get(element.localName)
    ) as { readonly __oeTag?: unknown } | undefined;
    if (constructor === undefined) return 'unknown';
    return typeof constructor.__oeTag === 'string' && constructor.__oeTag !== ''
      ? 'framework'
      : 'foreign';
  } catch {
    return 'unknown';
  }
}

/**
 * The static attribute seed of a NESTED custom-element host (the rule: this
 * module's doc). `origin` is the owning element's authored position, when the
 * emitted claim has one.
 */
export function assertNestedHostStaticAttributeSeed(
  element: Element,
  declared: readonly DeclaredStaticAttribute[],
  where: string,
  dynamicNames: readonly string[] = [],
  origin?: ClaimOrigin,
): void {
  if (nestedHostOwnership(element) !== 'foreign') {
    const authoredStatic = new Set(declared.map((entry) => asciiLower(entry.name)));
    const runtimeOnly = [...GENERATED_RUNTIME_ONLY_ATTRIBUTES].filter(
      (name) => !authoredStatic.has(asciiLower(name)),
    );
    assertStaticAttributeSeed(element, declared, where, [...dynamicNames, ...runtimeOnly], origin);
    return;
  }
  const reason = staticAuthoredAttributeSeedMismatch(element, declared, dynamicNames);
  if (reason !== null) throw leafClaimMismatch(`${reason} at ${where}`, origin);
}
