# ADR-0198: Finalize a staged static build from an installed Router

- Status: ACCEPTED
- Date: 2026-12-15

ADR-0171 allows a pipeline to add public files after a partial build.
The website needed private Router source to do so. Expose one synchronous
producer operation on the existing build-only Vite entry. Its callback
receives cache policy for the verified staged files and returns explicit
additional file names. Expose the two policy constants there too so edge
translators can group paths without guessing at hashed file names.

Only a partial record may be finalized. A failed producer leaves no
publishable output. The existing writer validates paths, retains the build
owner and seals the bytes including postprocessed HTML. Return the verified
public root. The producer is trusted build code and runs exclusively in
the owning pipeline. Keep record parsing, invalidation, staging, directory
traversal and incomplete reads private. A second CLI writer or an export
of the raw manifest helpers would duplicate or bypass these checks.

The same installed-site check exposed a source import in the menu.
Expose the existing side-effect-free preference and document helpers at
`@openelement/ui/theme` alongside the theme stylesheet. This keeps the
menu and toggle on a single storage key without loading element code.
