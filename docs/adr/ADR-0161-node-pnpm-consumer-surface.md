# ADR-0161: Node/pnpm consumer surface, npm-only distribution

- Status: ACCEPTED
- Supersedes: ADR-0108 for tooling. Its npm-only publishing decision stands.

## Context

ADR-0108 required a second runtime for Framework Mode development and
builds. Since alpha8 the repository uses Node with pnpm, a single workspace
lockfile, Vitest and Node-based CI. The packed `@openelement/*` artifacts
ship compiled JavaScript and declarations. Consumers can develop and build
a generated project with the same toolchain.

## Decision

- **npm is the only distribution channel.** This half of ADR-0108 stands:
  packages publish to npm in dependency order with Trusted Publishing and
  provenance; JSR is never a publish channel; packed artifacts keep the
  export-completeness, declarations, pure-ESM, dependency-range, and
  runtime-boundary gates before publication.
- **The supported consumer surface is Node + pnpm.** The generated starter is
  a plain Node project. Dependencies moved from the import map to
  `package.json` with exact release pins at adoption. Published-minimum
  policy now governs minimum versions. The starter manages its lifecycle
  through pnpm scripts and uses a generated `tsconfig.json` for types. A
  clean Node machine must `install` and `build` a generated project; the
  packed-starter consumer qualifications run dev, check, test, build, start,
  and the three-browser matrix through those scripts.
- **Runtime floors are stated per verified fact.** Node.js 24.2+ is the
  consumer floor: it is what the packed package engines declare and what CI
  exercises (including the packed-consumer serve matrix). The point floor is
  24.2, not bare 24, because the Router CLI gates on `import.meta.main`,
  which Node added in 24.2.0 — on 24.0/24.1 the guard is undefined and the
  CLI would silently exit 0. The repository development
  line is pinned by `.node-version` (24.18). Node 24.2 is the floor for every
  consumer surface including the create bootstrap (see the 2026-10-03
  amendment).
- **Documentation states the Node line.** READMEs, guides and starter
  surfaces describe the Node/pnpm lifecycle.

## Consequences

The published packages' export maps resolve `@openelement/*` subpaths
such as `/jsx-runtime`, `/vite` and `/nitro-mount`. Consumers need
neither an import map nor a second JavaScript runtime.

## Amendment (2026-10-03, owner ruling)

The owner retired the original bootstrap and its separate runtime.
Incidental compatibility with other hosts carries no support guarantee.

- **The create CLI ships as a Node bin**
  (`#!/usr/bin/env node`; npm bins `openelement-create` and
  `create-openelement`, both the packed `src/cli.js` entry). The documented
  bootstrap is a plain Node invocation — canonical
  `npm exec @openelement/create@alpha -- <name>`, with the `npx` short form
  and the pnpm `pnpm dlx --package=@openelement/create@alpha
  openelement-create <name>` variant (the packed package ships two bins, so
  the pnpm form names one explicitly) — verified against the published
  artifact. The 2026-09-21 consumer-scaffold exemption in the broad-permission
  tripwire retires with the command it covered.
- **The release/qualify toolchain is fully Node-hosted.** Packing, publishing,
  and the published/packed consumer qualifications run on Node via pnpm
  scripts; the portable-host migration (#1387) is complete for this surface.
  The engines floor for every retained package is `node >=24.2`.

## Amendment (2026-10-05, quick-start canonicalization #1507)

The canonical bootstrap spelling evolves from `npm exec
@openelement/create@alpha -- <name>` to `npm create @openelement@alpha
<name>`: npm's initializer alias resolves a bare `@scope` (optionally
`@scope@<tag>`) to `@scope/create` at the same tag, so the canonical command
names the scope and never repeats the `/create` suffix. Package, tag, and the
verified alternates (`npx` short form, explicit-bin `pnpm dlx`) are unchanged;
the single source remains `packages/create/src/install-command.ts`.

## Amendment (2026-11-05, registry-input enforcement)

The npm-only decision above also governs release-tool inputs: packed manifests
and modules reject the legacy `jsr:`, `@jsr/`, `@std/`, and `npm:@jsr/`
spellings instead of filtering them, and the dependency-age gate does not query
`npm.jsr.io`. This restates the decision's existing scope; it is not a new
policy.

## Amendment (2026-12-02, dependency release timing)

The repository retired the lockfile publish-date check and set
`minimumReleaseAge: 0` in `pnpm-workspace.yaml` so the workspace can install
packages as soon as the registry publishes them.

## Amendment (2026-12-27, Beta 3 Node floor)

[ADR-0205](./ADR-0205-beta3-three-package-topology.md) sets the Beta 3
consumer floor to `node >=22.12.0` and moves the development pin to Node
22.23.4. The earlier 24.2-floor rationale about the Router CLI gating on
`import.meta.main` is retired: the CLI and repository entry guards use the
`isMainModule` realpath fallback, so they hold on Node 22.12 where
`import.meta.main` is undefined. The Node 24.2 statements above describe the
Beta 2 line and are superseded for the three published Beta 3 packages by
ADR-0205.
