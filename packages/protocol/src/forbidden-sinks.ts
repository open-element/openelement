/**
 * Shared sink admission for the compiler, server rendering and generated DOM writes.
 *
 * This module is import-free and host-free by design (same base-of-graph
 * contract as void-tags.ts): all consumers import it, so a new
 * forbidden sink cannot be enforced on one boundary and missed on another.
 * This module owns the named-sink deny lists and the attribute-name policy
 * built on them (the one shared safe-attribute-name predicate and the one
 * camelCase→kebab-case casing rule); consumers delegate so the
 * boundary cannot diverge.
 *
 * The lists are fail closed and case-insensitive (attribute and property
 * names are compared lowercase, matching the HTML parser's name folding):
 *
 * - `FORBIDDEN_ATTRIBUTE_NAMES`: attribute names that must never be a static
 *   attribute or an `attr`/`bool` sink. `srcdoc` smuggles a full HTML
 *   document past attribute escaping; `innerHTML` is admissible only through
 *   the dedicated trusted-HTML `html` Part, never as a plain
 *   attribute name.
 * - `FORBIDDEN_PROPERTY_NAMES`: `prop` sink names that would re-prototype or
 *   re-construct the target element (prototype-pollution primitives).
 * - `RAW_TEXT_TAGS`: raw-text elements are outside the compiled grammar —
 *   their content cannot be escaped by the serializer.
 */
/** Names disallowed for both static and dynamic attribute writes. */
export const FORBIDDEN_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set(['innerhtml', 'srcdoc']);

/** Property names the compiler refuses as declared props. */
export const FORBIDDEN_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/** Elements whose text content must never be interpolated as markup. */
export const RAW_TEXT_TAGS: ReadonlySet<string> = new Set(['script', 'style']);

/** Sink categories the canonical deny list classifies. */
export type ForbiddenSinkKind = 'attr' | 'bool' | 'prop' | 'tag';

/** Boolean sink admission for runtime paths that never print the reason. */
export function isForbiddenSink(kind: ForbiddenSinkKind, name: string): boolean {
  switch (kind) {
    case 'attr':
    case 'bool':
      return FORBIDDEN_ATTRIBUTE_NAMES.has(name.toLowerCase());
    case 'prop':
      return FORBIDDEN_PROPERTY_NAMES.has(name.toLowerCase());
    case 'tag':
      return RAW_TEXT_TAGS.has(name.toLowerCase());
    default:
      return true;
  }
}

/**
 * Return a human-readable reason when `name` is a forbidden sink of `kind`,
 * or null when the name is admissible. Unknown kinds fail closed with a
 * reason instead of being waved through.
 */
export function forbiddenSinkReason(kind: ForbiddenSinkKind, name: string): string | null {
  if (!isForbiddenSink(kind, name)) return null;
  switch (kind) {
    case 'attr':
    case 'bool':
      return `attribute name ${JSON.stringify(name)} is a forbidden sink`;
    case 'prop':
      return `unsafe property sink name ${JSON.stringify(name)}`;
    case 'tag':
      return `raw-text element <${name}> is outside the compiled Part Program grammar`;
    default:
      return `unknown sink kind ${JSON.stringify(String(kind))}`;
  }
}

/**
 * The one safe-attribute-name predicate (#1033, #602). Attribute *names* are
 * not escaped on any render path, so a name must be valid HTML attribute-name
 * grammar (blocks quote/space injection), must not be an event handler
 * (`on*`, case-insensitive), and must not be a forbidden sink (`innerhtml`/
 * `srcdoc` — case-insensitive). Every boundary that admits an attribute name
 * — the compiler semantic core, the Part Program validator, the compiled
 * server validator, and the SSR head/meta name checks — delegates here, so
 * the rules cannot diverge per path.
 */
export function isSafeAttributeName(name: string): boolean {
  return (
    /^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(name) &&
    !/^on/i.test(name) &&
    !isForbiddenSink('attr', name)
  );
}

/**
 * The one camelCase → kebab-case casing rule for custom-element attribute
 * names, so `<x-el itemCount={5}>` round-trips as `item-count` on every
 * boundary that derives an attribute name from a prop name: the compiler's
 * property metadata, the SSR serializer, and the client attribute handling.
 */
export function camelToKebab(str: string): string {
  return str.replace(/([A-Z])/g, '-$1').toLowerCase();
}

/** Object prototype keys that must never be injected from untrusted props. */
export const DANGEROUS_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toString',
  'toLocaleString',
  'valueOf',
]);

/** Check whether a key is reserved by the object prototype and unsafe for prop assignment. */
export function isDangerousKey(key: string): boolean {
  return DANGEROUS_KEYS.has(key);
}
