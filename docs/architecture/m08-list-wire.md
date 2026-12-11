---
status: active
topic: M08 list wire protocol
summary: The private generated-leaf list wire, canonical primitive keys, occurrence matching, read-only claim verification and permitted seed state.
---

# M08 list wire protocol

This protocol extends the generated-leaf range, text and condition markers.
The original local slice record is dated 2026-11-13. [Range protocol](./m07-5-protocol-record.md)
· [Text and condition markers](./m08-text-boundary.md)
· [Original M08 list decision and evidence](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/architecture/m08-list-wire.md)

## 1. Wire

A claimable list starts with one `oe:each` comment and ends with one `oe:/each`
comment. Each entry starts with exactly one `oe:k:<token>` comment and runs up
to the next key marker or the list end.

```html
<!--oe:each--><!--oe:k:s:61--><li>a</li><!--oe:k:s:62--><li>b</li><!--oe:/each-->
```

Each marker parser accepts its own vocabulary. `parseEntryKeyMarker` owns the
`oe:k:` prefix. Ordinary mount-only lists use the opening marker alone.
Mount-only entries with direct structural children also use a closing marker to
bound placement as their children change.

## 2. Canonical key tokens

`encodeListKey` accepts three primitive kinds without coercing objects.

| Key | Token | Encoding |
| --- | --- | --- |
| String | `s:<lowercase hex>` | UTF-8 bytes. An unpaired surrogate is refused. |
| Finite number | `n:<String(value)>` | `-0` encodes as `0`. NaN and infinities are refused. |
| Boolean | `b:0` or `b:1` | Closed two-value alphabet. |

An unkeyed list uses its authored array index as the numeric key. The
canonical-token check verifies the exact number and boolean spellings and the
string token's even-length lowercase hex alphabet. Claim compares tokens as
strings without decoding the token.

An unsupported key causes SSR to throw `OEIR_LEAF_UNSUPPORTED_KEY` before
returning HTML. Fresh mount alone tolerates it and writes `oe:k:u`, which
claim refuses. An update to a claimed list preflights its keys and throws that
same unsupported-key error before touching the existing DOM, entries, owners
or subscriptions. A later legal update can use those entries.

## 3. Duplicate multiplicity

Each visit emits a key marker, including duplicate key visits. Claim pairs
occurrences of a token in order. Server `[a, a, c]` and client `[c, a, a]`
adopt both `a` entries in their original relative order, then move entries to
match the client order. Mounted updates match by strictly equal raw keys and
consume previous occurrences in order.

The seed predicate applies three checks. **S1** refuses an unsupported client
key. **S2** refuses an excess occurrence of a token present on both sides.
**S3** refuses a server token absent from the client list. Extra client
occurrences can insert during activation. Every inserted entry gets its own
marker so a later claim after `dispose(false)` can adopt it.

Placement moves only the entries needed when previous ranges remain intact.
Displaced nodes use placement against live DOM. Attached nodes use
`moveBefore()` when available, preserving focused controls and enabling
`connectedMoveCallback()`. Other placements use insertion.

## 4. Verify is read-only; activation is phase 2

Verification checks the anchors, key markers, entry templates and static seeds
in the shared cursor. Each items expression is evaluated once and each key
once per visited item. Nested structures that need a mapper binding receive
their client occurrence before the entry walk. The seed predicate and final
enclosing structure check run before DOM writes, subscriptions or entry
activation. A late verification failure releases owners and keeps borrowed DOM.

Activation compare-writes dynamic values, binds entry and list dependencies,
and synchronizes placement. An equal seed and order adopt existing nodes with
zero mutations. Reorder and client-more insertion can write during activation.

List-entry text refresh evaluates and coerces the value in authored order
before comparing live text. Equal text preserves node identity and selection.
Mounted keyed native HTML entries also compare live `data-*` values. A
changed expression, a removal or an outside edit triggers the needed write.

An eligible mounted keyed conditional retains the selected arm while its
direct nodes remain in the branch range. Refresh reads the new item and an
uncontrolled input keeps its dirty value. Switching arms or displacing a
direct node rebuilds the arm. An outside replacement of a nested descendant
can leave its binding on the displaced node. Static attribute edits can
persist until rebuild.

### 4.1 Permitted seed state (the single M08 definition)

The caller uses the same request snapshot for SSR and claim. The generated
leaf wire carries DOM and markers. The caller supplies the `props` and
`host.bindings` records to the renderer. The compiler checks the parsed
structure and each admitted slot. This classification applies to evidence
from the retired Alpha16–18 matrix and current verification.

| Observed at claim | Result |
| --- | --- |
| Equal value and structure | Clean claim with node identity and zero mutations. |
| Text, dynamic attribute or boolean value differs | Compare-write during activation and record the claim as non-clean. |
| Reorder or extra client entry allowed by the seed predicate | Move or insert during activation and record DOM mutations. |
| Wrong or missing structural marker, invalid static seed, incompatible branch shape or invalid key multiplicity | Refuse with the coded mismatch before activation and preserve borrowed DOM. |

A successful claim preserves pre-activation user input, focus and selection.
[Void input browser evidence](../../packages/compiler/__tests__/semantic-ir/generated-leaf.input-ssr.browser.test.ts)

## 5. SSR producer and the entry composition boundary

A list can claim in a flow parser context outside a template if every entry
child can claim. The same wire supports nested lists, conditions, supported
property bindings and component references without children recipes. SSR emits
an input's bound `value` as an attribute. Claim activates its property
binding after structural verification.

A mapper can return a nested `.map()` from a concise body or an admitted block.
The outer list uses a positional key and inner explicit keys belong to the
inner list. Empty inner lists retain their marker pair. Iteration captures the
array length once, skips holes, and visits present indices in order with their
authored index, including inherited entries and explicit `undefined`.

Mapper locals initialize in authored lexical order. A failing initializer
leaves the previous bindings in place. A successful update publishes the new
entry item, index and locals before refreshing its owned slots. Child props
refresh through their existing dependencies. Spread operands copy in authored
order and the reserved `key` stays with the list.

Caller-owned JSX children recipes inside list entries require a separate
definition owner and are refused. Insertion sites and children projections
inside entries, lists inside a reusable JSX element recipe, and lists under
restricted parser contexts stay mount-only.

## 6. Parsed DOM, not byte integrity

Claim verifies nodes after HTML parsing. A malformed or missing marker fails
when it changes the parsed structure. An EOF truncation such as
`<!--oe:/each` can parse to the same comment as the full bytes. Transport and
build boundaries own byte completeness.

## 8. Executable evidence

- Check canonical token encodings, marker families and S1–S3.
  [List keys](../../packages/element/__tests__/compiled-runtime/list-key.test.ts)
  · [List wire](../../packages/element/__tests__/compiled-runtime/list-wire.test.ts)
- Check emitted bytes, source maps, mapper binding scope and admission.
  [Compiler list tests](../../packages/compiler/__tests__/semantic-ir/generated-leaf.claim-list.test.ts)
  · [Mapper-local initialization](../../packages/compiler/__tests__/semantic-ir/generated-element.entry-local-tdz.test.ts)
- Parse real SSR output and verify zero-write adoption, permitted insertion,
  duplicate occurrence order, mismatch rollback, reclaim and bounded moves.
  [Browser list claim](../../packages/compiler/__tests__/semantic-ir/generated-leaf.claim-list.browser.test.ts)
  · [Board seed and claim](../../packages/compiler/__tests__/semantic-ir/generated-leaf.s2-ssr-claim.browser.test.ts)
- Measure retained row work and exercise native and fallback placement during
  updates. [Browser keyed work](../../packages/compiler/__tests__/semantic-ir/generated-leaf.keyed-work.browser.test.ts)

The original Node and Chromium results and the M08 review closure remain in
the dated record. [Original verification](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/architecture/m08-list-wire.md#8-evidence)
· [Signed Alpha16–18 evidence](./alpha16-18-semantic-test-matrix.md#alpha1618-evidence)
