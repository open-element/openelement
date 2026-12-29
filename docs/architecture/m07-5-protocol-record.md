---
status: active
topic: M07-5 protocol record
summary: Private generated-leaf rules for marker emission, attribute seeds, mismatch identity and HTML namespace checks.
---

# M07-5 protocol record

## D-2 marker suppression

The marker-suppression rule is accepted. The generator emits an `oe:r:` / `oe:/r:`
pair only when it emits a claim function for that component. A pure-mount
tree — a condition, a list, a property channel, or any other shape whose
claim is omitted — does not carry those comments in the generated source or
in the DOM after mount. `childNodes` and `innerHTML` do not gain the pair
because of this suppression. `children` and `textContent` stay the element
and text contract; this suppression does not rewrite them into another
contract.

When a claim function is emitted, the pair still appears under the existing
directory / generated-leaf convention: mount projection nodes include the
marker comments, and claim projection nodes are the range interiors.

## Static attribute seed

A generated-leaf claim checks static attributes as an ordered exact set, the
same rule the directory uses in `sameAttributes`. Names are compared after
HTML ASCII case folding: the claim path requires the HTML namespace, and the
DOM exposes HTML attribute names lowercased, so both the live and the
declared names are folded before the name comparison. Values stay exact.
Extra attributes, missing attributes, and a different order fail. The failure window does not write.
Dynamic slot names are not part of that static seed: their values are claim
writes after validation, and a mount-produced value may already be present.
On a fully static element the dynamic-name skip set is empty, so the check
is the directory rule. The directory consumer is not loosened, and its exact
set-and-order regression stays on `OE_RUNTIME_STATIC_RANGE_MISMATCH`.

## Mismatch identity

A generated-leaf structural mismatch throws `OpenElementError`. The code
value is the internal generated-leaf identity `OEIR_LEAF_CLAIM_MISMATCH`,
carried by the standard error class. It is not a bare `Error`. It is not
folded into `OE_RUNTIME_STATIC_RANGE_MISMATCH`. The directory keeps that
code and its existing case labels (`boundary`, `ordinal`, `order`,
`static-seed`, `consumed`, `busy`, `parent`). Validation that fails still
does not write.

The identity is deliberately **not** a member of the exported
`RuntimeErrorCode` catalogue. The catalogue requires every member to use the
`OE_` prefix (`packages/protocol/src/errors.ts`), and the repository's
error-dialect invariant test enforces that for every table
(`packages/element/__tests__/error-dialect.test.ts`). `OEIR_` is an internal
generated-leaf identity, so it stays internal: no public runtime code, no
`RuntimeErrorCode` member, and no public-interface or internal ABI snapshot change. If a
future slice wants this identity as public API, it must first record an owner
decision and either rename it into the `OE_` namespace or extend the dialect
invariant explicitly.

## HTML namespace

A generated-leaf claim requires `namespaceURI === "http://www.w3.org/1999/xhtml"`
on the claim parent, on each element ancestor, and on each claimed element.
`null` and every other namespace are refused. The failure window does not
write. Comments and text nodes are not element namespace checks. A
directory-root claim still reports a non-HTML parent through the directory
consumer as `OE_RUNTIME_STATIC_RANGE_MISMATCH`. That directory check is not
loosened.

## Claim writes

A successful directory claim stays committed. Recovery preserves borrowed
nodes without restoring every byte. Skip equal claim writes while retaining
subscriptions. Mount writes remain unconditional. A mutation-free update
alone cannot establish that claim skipped equal writes.
