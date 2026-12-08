# Examples

Three hand-runnable examples live in this directory. They are documentation and
acceptance inputs first: they are **not** pnpm workspace members, so no
`pnpm -r` task builds them and the root install does not install their
dependencies. Only one of them is consumed by a release gate; the status table
below is the whole truth, and `tools/repo/check-examples.ts` (wired into
`vp run check` as `check:examples`) enforces it:

- a new example cannot appear without a declared `gated`/`manual` status;
- a `gated` row must name an existing gate consumer;
- a `manual` row's own README must state that it is not part of the release gate;
- every candidate tarball name must match the current source version and name
  all six retained packages.

| Example | Release gate | Evidence |
| --- | --- | --- |
| `order-editor` | manual | Hand-run only: `npm install`, `npm run typecheck`, `npm run build`, `npm run start -- --mode=preview`, then `npm run test:browser` against a published-package install. It pins the published npm packages; no gate builds it. |
| `quote` | manual | Hand-run acceptance input for a local candidate: install the six candidate tarballs listed in its README, then run typecheck/build/start and `npm run test:browser` in three engines. No gate builds it. |
| `standalone-vite` | gated | `tools/release/consumer-packaged-element-compile-legs.ts` copies this exact tree into a scratch author project and builds it from the candidate tarballs; `tools/release/consumer-packaged-element.ts` exercises it in Chromium, Firefox and WebKit (packed gate `@openelement/tools-release#consumer:packaged-element`). |

## Version truth

Three different versions can legitimately appear in this directory, and only
one of them is the source line:

- **Source version** — `docs/release/release-state.json` `sourceVersion`, the
  version `vp run --filter @openelement/tools-release pack` writes into
  `openelement-<package>-<sourceVersion>.tgz`. A candidate install command must
  use exactly these names; `check:examples` fails when they drift.
- **Published version** — the `@openelement/*` pins in `order-editor` and
  `standalone-vite` `package.json` files are the published npm versions those
  examples were last proven with. They are snapshots, deliberately not
  restamped by the version-bump knob (the same rule as the root README npm
  examples): an example that says "pins the published packages" must keep
  pointing at versions a reader can actually install.
- **Framework version** — the `@openelement/*` dependency resolution inside
  `quote` is whatever candidate tarballs the reader installed by hand; that
  example declares no version pins of its own.

The release version bump does not edit these examples. If a bump changes the
candidate tarball version, update `quote/README.md` in the same commit — the
checker is the reminder, not a second procedure.

## Running an example by hand

Each example README carries its own copy-paste block. Two rules keep them
runnable:

1. Copy the example to a directory **outside** the checkout (or install its
   dependencies there) — an example is a consumer project, not a workspace
   member, so a repository-root install must not be assumed.
2. For a candidate tarball install, pass all six tarballs together so the
   consumer resolves the local candidate instead of a same-version registry
   package.
