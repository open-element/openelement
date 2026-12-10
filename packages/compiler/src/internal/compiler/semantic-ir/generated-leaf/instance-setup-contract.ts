/**
 * The retained-setup record contract: the `<Name>__setup` suffix, the host-record
 * property each body mode aliases, the site key and the root setup record names.
 *
 * Split out of `instance-emission.ts` (Alpha18 wave 5) as a verbatim move; the
 * entry re-exports this module's surface unchanged.
 */

import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import { INTERNAL_PREFIX } from './emission.ts';

/**
 * 16b-LC retained-child: the module-local setup factory a RETAINED hostless child exposes to
 * its retaining reference site (`<Name>__setup`). Synthesized from the
 * component's own name, exactly like `<Name>__mount`/`<Name>__claim`, so it can
 * never collide with another component's generated declarations; it adds no
 * descriptor row, no metadata and no diagnostic. The factory runs once on the
 * ledger-owned retained scope and its return value is the retained record the
 * child body aliases.
 */
export const LEAF_SETUP_SUFFIX = '__setup';

/**
 * The retained-record source property of each generated host record:
 * the ROOT body aliases the shell's retained `bindings` record, while a LEAF
 * body aliases the compiler-private `setup` property of the child host literal
 * the retaining reference site built. One property per body mode; no runtime
 * probing and no fallback branch.
 */
export const ROOT_SETUP_HOST_PROPERTY = 'bindings';

export const LEAF_SETUP_HOST_PROPERTY = 'setup';

/**
 * 16b-LC retained-child site key: the ONE authored-span literal emitted by both the mount
 * and the claim reference-site emitters. Identity is the authored span
 * (`SourceSpan` UTF-16 start/end), so the same site re-claiming on a new connection
 * reuses the same ledger entry and two distinct sites can never share one. The
 * runtime never parses or derives it.
 */
export function siteKeyLiteral(span: SourceSpan): string {
  return JSON.stringify(`${span.file}:${span.start}:${span.end}`);
}

/**
 * Root mount/claim alias of the retained setup record (`__oe_host.bindings`).
 * Presence is checked with `Object.hasOwn`, so a legitimately `undefined` setup
 * value is retained; the host-binding `__oe_requireBinding` helper keeps its
 * documented undefined-means-missing identity (two records, two deliberate
 * semantics).
 */
export const ROOT_SETUP_RECORD: string = `${INTERNAL_PREFIX}setup`;

/** The own-property presence helper used by the root mount/claim aliases. */
export const ROOT_SETUP_REQUIRE: string = `${INTERNAL_PREFIX}requireRootSetup`;
