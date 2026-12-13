# ADR-0160: Architecture-debt repayment charter (alpha6)

- Status: ACCEPTED — alpha6 lane (2026-09-29)
- Tracking: #1467
- Preserves: ADR-0143, ADR-0148, ADR-0152, ADR-0157, ADR-0158, ADR-0159

## Rules

a) **Generated server entries only wire routes.** Select handlers, bind
renderers and forward requests. Keep action dispatch, same-origin checks,
response headers and scheduling in typed runtime modules with unit tests.
Bind action handlers before dispatch. Loaders and function pages await their
results before rendering. Request adapters forward response bodies.
See `entry-renderer.actions-ssg.test.ts` and `server-runtime-action-runtime.test.ts`.

b) **One tree-walking serializer.** The compiled Element serializer has
exactly one implementation per walk. The server and runtime-seed
serialization paths already share one escape implementation
(`internal/core/html-escape.ts`); `compiled-escape-parity.test.ts` pins
byte parity between the call sites. A stage may not fork a second walker,
add a concatenation fallback that re-walks, or route special cases into
their own serializer.

c) **Keep the semantic core independent of Router.** Under ADR-0148,
`packages/compiler/src/internal/compiler/semantic-core/` takes versioned
plain data for admission. It must not import Router types, route tables or
SSG policy. Keep parser-specific behavior behind `ParserPort`.

d) **Client asset injection is manifest-driven.** Islands, enhancer scripts,
and critical assets attach to a route through the build manifest
(`island-manifest.ts`, `client-island-entries.ts`,
`critical-assets.ts` in `packages/router/src/vite/internal/ssg/`).
Business identity — route, page, island name — is never derived from
chunk file names. Chunk names may be content hashes, but no generated or
runtime code parses them to decide what to inject.

e) **Version the protocol.** Generated artifacts carry identifiers that
consumers check, including registry markers, ABI versions and error codes.
Do not embed historical release labels. Exact package pins required by the
consumer contract follow ADR-0186.

f) **Preserve output invariants.** For behavior-preserving refactors, compare
fixture and site HTML, manifests and generated entries byte for byte. Before
an intentional change, record the artifact, expected difference, rationale
and tests proving the remaining protocol guarantees. Investigate any
unexplained difference without relaxing the assertions.

## Client asset manifest

Build the client before SSG. Client-bearing builds require exactly one
`virtual:open-client-entry` in `dist/client/.vite/manifest.json`. Static-only
output must not acquire client JavaScript. Render scripts with the document.

Resolve package aliases to actual module paths. In `client-asset-manifest.ts`,
`moduleIdentityMatches` compares normalized path segments after removing
query and extension differences. Multiple delivery tags may share a module.
Each tag has exactly one owner, even when two declarations emit the same file.
`islandChunkMapFromAssetManifest` must resolve all selected islands before
writing any page manifest. Never publish a partial join.

Build failures use the `ClientAssetErrorCode` catalog with prefix
`OE_CLIENT_ASSET_`.

- `MANIFEST_READ` and `MANIFEST_MALFORMED` distinguish inaccessible and invalid manifests.
- `ENTRY_MISSING` and `ENTRY_AMBIGUOUS` enforce entry cardinality.
- `ISLAND_UNMAPPED`, `ISLAND_IDENTITY_AMBIGUOUS` and `ISLAND_TAG_DUPLICATE` protect delivery identity.
- `STYLESHEET_MISSING` rejects a missing stylesheet.

See `client-asset-manifest.test.ts`, `ssg-postprocess.test.ts` and
`static-only-build.test.ts`.

## Error protocol

Stable codes and phases identify runtime and build failures. Preserve the
original message when converting server errors. The error record's `code`
field is a wire commitment under P2, including problem JSON. Keep
`serveError` failures in phase `ssr` and nonrecoverable. Renaming a shipped
code, changing a frozen message or altering the wire contract requires
reopening this decision and updating `error-codes.test.ts`.
