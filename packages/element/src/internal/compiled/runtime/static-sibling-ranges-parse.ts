/**
 * The static-sibling directory's skeleton parser and static-seed matcher: it
 * reads the paired range markers, refuses nested/foreign content, skips the
 * leading marked style links and compares each range's interior against the
 * caller's declaration.
 *
 * Split out of `static-sibling-ranges.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim. It imports
 * the DOM admission primitives but never the claim state machine, so the
 * entry module can keep owning `open`/`claim` without a cycle.
 */
import { isMarkedStyleDeliveryNode } from '../style-link-tags.ts';
import { isClaimParentShadowRoot, staticAttributeSeedMismatch } from './claim-invariants.ts';
import { parseRangeMarker } from './markers.ts';
import {
  childAt,
  childrenOf,
  elementRejection,
  fail,
  type StaticSiblingDirectoryParent,
} from './static-sibling-ranges-dom.ts';

/** One node the caller declares. Compared against the parsed DOM, not HTML source. */
export interface DeclaredStaticNode {
  readonly kind: 'element' | 'text';
  readonly localName?: string;
  readonly attributes?: readonly { readonly name: string; readonly value: string }[];
  readonly nodeValue?: string | null;
  readonly children?: readonly DeclaredStaticNode[];
}

/** One parsed range: the paired markers, their ordinal and the between nodes. */
export interface ParsedRange {
  readonly ordinal: number;
  readonly start: Node;
  readonly end: Node;
  readonly interior: readonly Node[];
}

function rejectNestedMarker(node: Node, source: string): void {
  if (node.nodeType === 8) {
    const value = node.nodeValue ?? '';
    if (parseRangeMarker(value) !== null) {
      fail(source, `boundary: nested or mismatched marker ${JSON.stringify(value)}`);
    }
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node as Element;
  const rejection = elementRejection(element);
  if (rejection) {
    fail(source, `parent: unsupported element inside a static range (${rejection})`);
  }
  for (const child of childrenOf(element)) rejectNestedMarker(child, source);
}

/**
 * The number of LEADING canonical marked stylesheet `<link>` nodes a claim
 * parent delivers before its authored content (M09-2e / #1803; F16 nested-light
 * lift).
 *
 * A claim parent that is a ShadowRoot is a parser-adopted DSD template. The
 * runtime prefixes that template with the marked links it owns: the module's
 * own declared sheets, plus — when a nested LIGHT child is expanded into the
 * same template — that child's lifted sheets. Those nodes are borrowed
 * delivery markup, never static-directory content, so the directory parse
 * starts after the run. The predicate is the canonical marked-link owner's
 * (`style-link-tags.ts` `isMarkedStyleDeliveryNode`, which the emitted claim
 * walk consumes too). The marked inline `<style data-oe-static-styles>` form
 * carries the same thin sheet when the site build inlines DSD CSS. An unmarked
 * `<link>`, a marked `<link>` with a foreign relation, an unmarked `<style>`,
 * or a marked delivery node past the run is NOT prefix and stays the
 * structural mismatch it always was.
 *
 * Scoped to the claim ROOT: an element directory's first child is never a
 * style link, so no other parent skips anything.
 */
function leadingStyleLinkCount(parent: StaticSiblingDirectoryParent): number {
  if (!isClaimParentShadowRoot(parent)) return 0;
  const children = parent.childNodes;
  let count = 0;
  for (;;) {
    const node = count < children.length ? childAt(children, count) : null;
    if (!isMarkedStyleDeliveryNode(node)) return count;
    count += 1;
  }
}

/**
 * The parent must be only sibling ranges. Ordinals are strictly increasing.
 * Every ordinal `>= requiredFrom` (the unconsumed suffix) must be present.
 * The start slot must carry the start spelling `oe:r:<n>`; an end marker
 * `oe:/r:<n>` there is malformed, not a start whose close happens to follow.
 * A retained-DOM dispose rewinds the cursor to the released ordinal, so those
 * markers are the unconsumed suffix again. A detach dispose keeps the
 * tombstone and never rewinds: its markers are absent and the suffix starts
 * after them.
 */
export function parseDirectory(
  parent: StaticSiblingDirectoryParent,
  count: number,
  source: string,
  requiredFrom: number,
): ParsedRange[] {
  const all = childrenOf(parent);
  const skip = leadingStyleLinkCount(parent);
  const children = skip === 0 ? all : all.slice(skip);
  const ranges: ParsedRange[] = [];
  let index = 0;
  let previous = -1;
  while (index < children.length) {
    const start = children[index];
    if (!start || start.nodeType !== 8) {
      fail(
        source,
        `boundary: outside node is not a range start (${JSON.stringify(start?.nodeValue)})`,
      );
    }
    const startMarker = parseRangeMarker(start.nodeValue);
    if (startMarker === null) {
      fail(source, `ordinal: non-canonical start ${JSON.stringify(start.nodeValue)}`);
    }
    // The pair spelling has a start (`oe:r:<n>`) and an end (`oe:/r:<n>`). The
    // start slot reads only the start spelling; an end marker there is a
    // malformed skeleton, not a start that happens to close later.
    if (startMarker.end) {
      fail(source, `boundary: end marker in a start slot ${JSON.stringify(start.nodeValue)}`);
    }
    const ordinal = startMarker.ordinal;
    if (ordinal <= previous || ordinal >= count) {
      fail(source, `order: start ordinal ${ordinal} is duplicate, gapped, or out of bounds`);
    }
    if (ordinal > previous + 1 && ordinal > requiredFrom) {
      fail(source, `order: gap before ordinal ${ordinal}`);
    }
    previous = ordinal;
    index += 1;
    const interior: Node[] = [];
    let closed = false;
    for (; index < children.length; index += 1) {
      const node = children[index];
      if (!node) break;
      if (node.nodeType === 8) {
        const marker = parseRangeMarker(node.nodeValue);
        if (marker !== null && marker.end && marker.ordinal === ordinal) {
          closed = true;
          break;
        }
        if (marker !== null && !marker.end) {
          fail(source, `boundary: crossed or nested start ${JSON.stringify(node.nodeValue)}`);
        }
        if (marker !== null) {
          fail(source, `boundary: mismatched end ${JSON.stringify(node.nodeValue)}`);
        }
      }
      rejectNestedMarker(node, source);
      interior.push(node);
    }
    if (!closed) fail(source, `boundary: missing end for ordinal ${ordinal}`);
    const end = children[index];
    if (!end) fail(source, `boundary: missing end for ordinal ${ordinal}`);
    ranges.push({ ordinal, start, end, interior });
    index += 1;
  }
  // The committed ordinals are strictly increasing (checked above), so the
  // unconsumed suffix is present exactly when it is gapless: walk the parsed
  // ranges once. The former `.some` loop rescanned `ranges` per ordinal, which
  // made one directory open O(N^2) in the declared range count.
  let expected = requiredFrom;
  for (const range of ranges) {
    if (range.ordinal < expected) continue;
    if (range.ordinal !== expected) break;
    expected += 1;
  }
  if (expected < count) {
    fail(source, `order: unconsumed ordinal ${expected} is missing`);
  }
  return ranges;
}

function sameAttributes(
  element: Element,
  expected: readonly { readonly name: string; readonly value: string }[],
): boolean {
  // One rule, one implementation: the seed predicate in `claim-invariants.ts`
  // is what the generated leaf claim asserts too. Only the error identity
  // differs (directory code here, leaf code there).
  return staticAttributeSeedMismatch(element, expected) === null;
}

function matches(node: Node, declared: DeclaredStaticNode, source: string): boolean {
  if (declared.kind === 'text') {
    return node.nodeType === 3 && node.nodeValue === (declared.nodeValue ?? '');
  }
  if (declared.kind !== 'element') {
    fail(source, `static-seed: undeclared kind ${JSON.stringify(declared.kind)}`);
  }
  if (node.nodeType !== 1) return false;
  const element = node as Element;
  const rejection = elementRejection(element);
  if (rejection) {
    fail(source, `parent: unsupported element inside a static range (${rejection})`);
  }
  if (element.localName !== declared.localName) return false;
  if (!sameAttributes(element, declared.attributes ?? [])) return false;
  const children = childrenOf(element);
  const declaredChildren = declared.children ?? [];
  if (children.length !== declaredChildren.length) return false;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    const expected = declaredChildren[index];
    if (!child || !expected || !matches(child, expected, source)) return false;
  }
  return true;
}

/**
 * Re-validate ONE already-indexed range against the live DOM immediately before
 * its claim activates it.
 *
 * The open validated the WHOLE marker skeleton once, so a claim must not parse
 * the directory again (that was the O(N^2) read pattern). It must still refuse
 * its OWN range when the retained DOM changed between the open and the claim —
 * the open-time `ParsedRange` is an index into the open's declaration pass, not
 * a claim-time observation. This reads only this range: the live spelling of
 * its start/end markers, the pair's parent, and the live sibling chain from the
 * start marker to the end marker, compared by OBJECT IDENTITY against the
 * open-time `interior` list. Cost is O(k) in the range's declared interior
 * size, never O(N) in the directory's range count.
 *
 * `matchInterior` (called next) still compares the cached `interior` nodes' own
 * content (text values, element names, attributes and their subtrees); this
 * function adds what that comparison cannot see: a marker whose comment text
 * was edited in place, an interior node detached or replaced, and siblings
 * inserted between/around the cached interior nodes.
 */
export function matchLiveRange(
  range: ParsedRange,
  parent: StaticSiblingDirectoryParent,
  source: string,
): void {
  const startMarker = parseRangeMarker(range.start.nodeValue);
  if (startMarker === null || startMarker.end || startMarker.ordinal !== range.ordinal) {
    fail(source, `boundary: ordinal ${range.ordinal} start marker changed after the open`);
  }
  const endMarker = parseRangeMarker(range.end.nodeValue);
  if (endMarker === null || !endMarker.end || endMarker.ordinal !== range.ordinal) {
    fail(source, `boundary: ordinal ${range.ordinal} end marker changed after the open`);
  }
  if (range.start.parentNode !== parent || range.end.parentNode !== parent) {
    fail(source, `boundary: ordinal ${range.ordinal} marker pair left the directory parent`);
  }
  let cursor: Node | null = range.start.nextSibling;
  for (const node of range.interior) {
    if (cursor !== node) {
      fail(source, `static-seed: ordinal ${range.ordinal} interior is not the live sibling chain`);
    }
    cursor = node.nextSibling;
  }
  if (cursor !== range.end) {
    fail(source, `static-seed: ordinal ${range.ordinal} interior is not the live sibling chain`);
  }
}

export function matchInterior(
  interior: readonly Node[],
  declared: readonly DeclaredStaticNode[],
  source: string,
): void {
  if (interior.length !== declared.length) {
    fail(source, `static-seed: interior length ${interior.length} !== ${declared.length}`);
  }
  for (let index = 0; index < interior.length; index += 1) {
    const node = interior[index];
    const expected = declared[index];
    if (!node || !expected || !matches(node, expected, source)) {
      fail(source, `static-seed: node ${index} does not match the declaration`);
    }
  }
}
