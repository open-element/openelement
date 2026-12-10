---
status: active
topic: M08 text boundary protocol
summary: Generated dynamic-text and condition markers, verification before activation, parser restrictions and claim failure behavior.
---

# M08 text boundary protocol

Generated claim walks parsed HTML with the same dynamic text and condition
boundaries that the compiler's mount and SSR functions emit. The wire is private
to matched artifacts. This extends the [signed leaf-range protocol](./m07-5-protocol-record.md),
including directory D-1 recovery.

## 1. Standard pair

```text
<!--oe:t:<n>-->TEXT?<!--oe:/t:<n>-->
```

A claimable dynamic text slot has a pre-order ordinal local to its component or
recipe chunk. A children recipe starts its own ordinal sequence at zero.
Mount and SSR use the shared marker writer. An empty SSR value produces two
adjacent comments. An empty mount Text node serializes to zero bytes. The
mount-only path omits these pairs. Adjacent static text, including across a
fragment, merges into the parser's single run in claimable chunks and directory
seeds. The emitted view leaves the authored model intact.

[Marker vocabulary](../../packages/element/src/internal/compiled/runtime/markers.ts)
owns the exact spellings. Text, range and condition families parse separately.
An absent generated ordinal is an internal compiler failure.

## 2. Node cursor

Verification advances a live `{ node }` cursor by `nextSibling`. A dynamic
slot consumes exactly `start, zero or one Text, end` at the current position.
The assertion checks the expected Comment kind, marker side and ordinal.
Missing, mistyped and foreign markers fail with the internal
`OEIR_LEAF_CLAIM_MISMATCH` code. The diagnostic identifies the expected
position and keeps foreign comment text out of the message.

The cursor consumes the closing marker before activation. A later insertion
before that marker leaves the sibling walk intact.

## 3. Empty slot, lazy update and failure

An empty parsed slot with an empty client value adopts the two markers without
creating a node. A first non-empty value inserts a Text before the closing
marker and registers its removal on the claim scope. If a Text exists,
the writer changes `nodeValue` only when necessary. Clearing the value retains
the Text for reuse. The scope cleanup owns any lazy node outside the original
projected node array.

A successful claim of matching parsed values makes zero DOM writes. Parser
normalization, such as carriage return or NUL, can require a first activation
write. Structural verification writes nothing, opens no subscription and
performs no lazy insertion. Authored tests and setup snapshots can still
evaluate during verification. Nested composition appends to the activation
queue, and the shared cursor owner drains it after the complete structure and
extra-node checks pass. A non-shared claim runs its activation inline after
verification.

On activation failure, rollback uses `dispose(false)`. It closes resources
while preserving borrowed DOM and any earlier activation writes. A later
connection can retry a failed adopted region. Mount has its own detach
rollback. [Runtime projection contract](./jsx-value-and-children-model-execution.md#41b-exception-safe-setup-and-insertion)

## 4. Restricted parser contexts

Dynamic text needs a parser context that preserves both markers as Comment
nodes and leaves the text at the walked location. The compiler tracks the
current context through component references and insertion recipes. Unsupported
text and children projection in a restricted context raise the source-located
`OEIR_LEAF_UNSUPPORTED_TEXT_CONTEXT` refusal.

| Context | Reason for refusal |
| --- | --- |
| `textarea`, `title` | RCDATA parses marker syntax as text. |
| `script`, `style`, `xmp`, `iframe`, `noembed`, `noframes`, `plaintext` | Raw-text parsing does not expose the expected comments. |
| `template` | The parser places children in `.content`. |
| `noscript` | Comment shape depends on whether scripting is enabled. |
| `svg`, `math` | Claim is HTML-namespace-only for these boundaries. |
| `table`, `colgroup`, `col`, `thead`, `tbody`, `tfoot`, `tr` | Foster parenting can move text out of the walked region. |
| `select`, `optgroup`, `option` | Conservative admission boundary. |

`td`, `th` and a table-level `caption` restore ordinary flow. Foster-parenting
contexts admit whitespace-only static text using the HTML space characters.
A caller that wraps emitted bytes in a restricted parser context can fail at
claim even when the compiler could not inspect the wrapper.

The generated notes edit page uses the textarea `value` property instead of
an RCDATA child expression. The server's serialized `value` attribute is inert
on textarea. The property seed restores the initial body on the client, while
the no-JavaScript textarea remains blank. [Property-seed seam](./seams.md) ·
[Notes fixture](../../tests/fixtures/router-native-framework/)

## 5. Old `__h` wire is incompatible

The old `__h` / `__t` server output has no text markers. The generated claim
reports `OEIR_LEAF_CLAIM_MISMATCH` on those pair-free bytes. The
[clean-path browser case](../../packages/compiler/__tests__/semantic-ir/generated-leaf.claim.browser.clean-path-browser.test.ts)
checks the refusal and claims the matched generated producer.

## 6. Conditions and lists

The fixed `oe:when` and `oe:/when` pair bounds a condition without an ordinal
or branch id. Mount and SSR emit the selected branch between those comments,
with the branch's text ordinals starting at zero. Claim verifies the expected
client branch and closes the range before subscription activation. A
server-empty branch can insert the client branch during activation. A stripped
end or incompatible non-empty structure fails closed. A condition below a
restricted parser context uses the mount-only path. A text-context violation
inside a claimable branch is still a compiler refusal.

Alpha19 also claims condition regions inside adopted list entries using the
client item available during verification. The update closure reads the rebound
mapper parameter after same-key replacement. Branch builders keep their own
refresh bindings. [List protocol](./m08-list-wire.md) ·
[Keyed replacement browser case](../../packages/compiler/__tests__/semantic-ir/generated-leaf.keyed-work.browser.test.ts)

## Evidence and history

- [Text wire compiler cases](../../packages/compiler/__tests__/semantic-ir/generated-leaf.text-boundary.test.ts)
  cover markers, normalization, source locations and parser admission.
  [Text claim cases](../../packages/compiler/__tests__/semantic-ir/generated-leaf.text-boundary.browser.test.ts)
  and [lazy write and cursor cases](../../packages/compiler/__tests__/semantic-ir/generated-leaf.text-boundary.lazy-and-cursor.browser.test.ts)
  exercise empty/value transitions, zero mutation, rollback and parser behavior.
- [Condition claim cases](../../packages/compiler/__tests__/semantic-ir/generated-leaf.claim-condition.browser.test.ts)
  cover setup snapshots, branch lifecycle, shared cursor and activation
  failure. [Malformed claim cases](../../packages/compiler/__tests__/semantic-ir/generated-leaf.claim-negatives.browser.test.ts)
  check verification failures before activation. [Condition properties](../../packages/compiler/__tests__/semantic-ir/generated-element.condition-properties.browser.test.ts)
  covers retained host reconnect and update.

The [original M08 local record](https://github.com/open-element/openelement/blob/0869f8892299d3b2e3531990b662085e35d5be7c/docs/architecture/m08-text-boundary.md)
preserves the landing revisions, the textarea decision and the evidence
limitations at that revision. Its historical scope was a local slice.
[Current semantic verification](./alpha16-18-semantic-test-matrix.md) states
how candidate evidence is collected and recorded.
