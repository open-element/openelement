/**
 * The static slice of the server HTML producer (M08-1a).
 *
 * Split from `server-emission.ts` (Alpha18 L1). A claimable component whose
 * roots are fully static emits `<Name>__ssr()` returning the literal bytes the
 * mount would build; this module owns that compile-time rendering, including
 * the marker/range rules and the void-element slice. Escaping is not
 * re-implemented here: the emitted code calls the runtime's `escapeText` /
 * `escapeAttrValue`.
 */

import { formValue } from './form-value.ts';
import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import { VOID_TAGS } from '@openelement/protocol/part-program';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { BOOLEAN_ATTRIBUTES } from '../../semantic-core/attribute-classification.ts';
import { type SlotAnchors, normalizeTextRuns, slotNameOf } from './structure-emission-view.ts';
import { directoryParentAllowed, staticChildDirectory } from './structure-directory.ts';
import type { EmissionHelpers } from './runtime-imports.ts';
import { TAG_PATTERN } from './emission-names.ts';
import { CLIENT_ONLY_ATTRIBUTE_CHANNELS } from './attribute-channels.ts';

/**
 * SSR producer, static slice (M08-1a).
 *
 * A claimable component whose roots are fully static also emits `<Name>__ssr()`,
 * which returns the HTML the mount would build — at compile time, because a
 * static subtree's bytes are known then. The point is the pairing: a generated
 * module that can claim existing DOM can now also produce that DOM, which is
 * the precondition for the M08 SSR→claim parity proof.
 *
 * Boundary of this slice: dynamic text/attribute/property slots, conditions,
 * lists, component references and insertion sites return `null`, so no `__ssr`
 * is emitted for them. Slice M08-1b adds the admitted dynamic slots; the
 * void-element slice admits canonical `VOID_TAGS` as a start tag + attributes
 * with no close tag. For every other shape the absence of `__ssr` is the honest
 * shape of "this component is not SSR-producible yet".
 *
 * Escaping is NOT re-implemented here: the emitted code calls the runtime's
 * `escapeText` / `escapeAttrValue`, which are the same contract the serializers
 * use. A second escape table in the compiler would be exactly the drift P6
 * forbids.
 */
export function staticSsrDirectory(
  helpers: EmissionHelpers,
  ranges: readonly FunctionModelNode[],
  slots: SlotAnchors | null,
): string | null {
  const parts: string[] = [];
  for (const [ordinal, range] of ranges.entries()) {
    // The mount suppresses directories inside a range (`allowDirectory` false
    // in emitMountedDirectory), so a range interior never carries its own
    // `oe:r` pair. The SSR form is the same tree: markers stop at this range
    // layer. Emitting markers into the interior would put nested comments
    // there and the directory parser would refuse its own SSR output.
    const inner = staticSsrNode(helpers, range, false, slots);
    if (inner === null) return null;
    parts.push(
      `"<!--" + ${helpers.use('markerText')}(${helpers.use('rangeMarker')}(${ordinal})) + "-->"`,
      inner,
      `"<!--" + ${helpers.use('markerText')}(${helpers.use('rangeMarker')}(${ordinal}, true)) + "-->"`,
    );
  }
  return parts.length === 0 ? '""' : parts.join(' + ');
}

export function staticSsrExpression(
  helpers: EmissionHelpers,
  nodes: readonly FunctionModelNode[],
  markers: boolean,
  slots: SlotAnchors | null,
): string | null {
  const parts: string[] = [];
  for (const node of normalizeTextRuns(nodes)) {
    const part = staticSsrNode(helpers, node, markers, slots);
    if (part === null) return null;
    parts.push(part);
  }
  return parts.length === 0 ? '""' : parts.join(' + ');
}

export function literalText(value: string): string {
  return JSON.stringify(value);
}

function staticSsrNode(
  helpers: EmissionHelpers,
  node: FunctionModelNode,
  markers: boolean,
  slots: SlotAnchors | null,
): string | null {
  if (node.kind === 'text') return `${helpers.use('escapeText')}(${literalText(node.value)})`;
  if (node.kind === 'fragment') return staticSsrExpression(helpers, node.children, markers, slots);
  if (node.kind !== 'element') return null;
  if (!TAG_PATTERN.test(node.tag) || formValue(node)) return null;
  // alpha16 nested-expansion: a DASH tag is a nested custom-element host, and a
  // host's markup is only correct once the render has had the chance to expand
  // it. The static form is a compile-time string with no such call, so a static
  // host would silently stay unexpanded — the exact defect this slice exists to
  // fix. Returning null here routes the whole component to the dynamic producer,
  // whose dash-tag branch routes through `nestedHost` and falls back to these
  // same literal bytes when nothing admits the tag.
  if (node.tag.includes('-')) return null;
  const isVoid = VOID_TAGS.has(node.tag);
  // A void element has no content model. The frontend refuses authored
  // children with `OEC9013`; this null is the generator's fail-closed guard for
  // a model that bypassed the source diagnostic (never a child drop).
  if (isVoid && node.children.length > 0) return null;
  const attributes: string[] = [];
  for (const attribute of node.attributes) {
    // Client-only channels render no bytes: skipping them keeps a component
    // with only handlers/refs on the M08-1a static producer path.
    if (attribute.kind === 'dynamic' && CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
      continue;
    }
    // Slice 1a: static attributes only. A dynamic slot means the value is not
    // known at compile time, so this component has no static SSR form yet.
    if (attribute.kind !== 'static') return null;
    if (unsafeStreamFrameAttribute(attribute.name, attribute.value)) return null;
    // Same canonical spelling as the mount: a static BOOLEAN attribute renders
    // as `name=""` (the class lane and the HTML parser's own spelling), so the
    // SSR bytes and the created DOM agree byte-for-byte.
    const staticValue = BOOLEAN_ATTRIBUTES.has(attribute.name.toLowerCase()) ? '' : attribute.value;
    attributes.push(
      [
        '" "',
        literalText(`${attribute.name}="`),
        `${helpers.use('escapeAttrValue')}(${literalText(staticValue)})`,
        literalText('"'),
      ].join(' + '),
    );
  }
  const open = `"<${node.tag}"`;
  // HTML void elements: the start tag and its attributes, no close tag. A
  // `</input>` would be parsed as a stray end tag by the HTML parser and the
  // claim's fixed cursor never expects it.
  if (isVoid) return [open, ...attributes, '">"'].join(' + ');
  // The mount wraps a static sibling directory in its marker comments; the SSR
  // form must carry the same comments or the claim cannot find its ranges.
  const childMarkers = markers && directoryParentAllowed(node.tag);
  const directory = childMarkers ? staticChildDirectory(node) : null;
  const children =
    directory === null
      ? staticSsrExpression(helpers, node.children, childMarkers, slots)
      : staticSsrDirectory(helpers, directory, slots);
  if (children === null) return null;
  const close = `"</${node.tag}>"`;
  // The slot anchor brackets the slot ELEMENT'S INTERIOR, not the element: the
  // serializer substitutes the caller's children for the fallback content and
  // keeps the `<slot>` node itself, which is exactly the shape the class lane's
  // projected-children channel produces (`<slot name="x">…projection…</slot>`).
  // A light root is the only root whose children are projections; the caller
  // gates `slots` to that case, and a slotless tree passes null, so its bytes
  // stay byte-identical.
  if (node.tag !== 'slot' || slots === null) {
    return [open, ...attributes, '">"', children, close].join(' + ');
  }
  const ordinal = slots.get(node);
  const name = ordinal === undefined ? null : slotNameOf(node);
  // A slot this producer's map does not cover (a reusable-JSX body is its own
  // render helper and is not part of the root's map) is emitted UNANCHORED, not
  // refused: an unprojected slot must still render its fallback, and a
  // projection into it fails closed at the serializer because no anchor names
  // it. A non-static name never reaches here — `lightSlotAnchorsEnabled` refused it.
  if (name === null || ordinal === undefined) {
    return [open, ...attributes, '">"', children, close].join(' + ');
  }
  return [
    open,
    ...attributes,
    '">"',
    `"<!--" + ${helpers.use('markerText')}(${helpers.use('slotAnchorMarker')}(${ordinal}, ${literalText(name)})) + "-->"`,
    children,
    `"<!--" + ${helpers.use('markerText')}(${helpers.use('slotAnchorMarker')}(${ordinal}, ${literalText(name)}, true)) + "-->"`,
    close,
  ].join(' + ');
}
