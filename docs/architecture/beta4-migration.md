---
status: active
topic: Beta 3 to Beta 4 migration guide and rollback matrix
summary: Step-by-step authoring migration, the oe migrate beta4 codemod, the Beta 4 dual-track compatibility window ending at Beta 5 / 1.0 RC, and rollback rules.
---

# Beta 3 → Beta 4 migration guide

Beta 4 keeps the three-package line and the standard HTML / Custom Element /
Declarative Shadow DOM output contract. It narrows and unifies the **authoring**
surface described in [ADR-0207](../adr/ADR-0207-beta4-authoring-contract.md):
zero-config components are the default in Router apps and standalone Vite apps,
`export const openElement` sidecars are deprecated, call-site `hydrate` replaces
component-level hydration defaults, Shadow DOM is declared with native
`<template shadowrootmode>` roots, and Layer-2 `defineElement` is narrowed to
external Web Component contract metadata (published component packages and
explicit `tag` overrides).

## What changed

| Beta 3 authoring | Beta 4 authoring | Compatibility window |
| --- | --- | --- |
| `export const openElement = { root, hydrate, styles, properties }` | Plain component function + `import './x.css'` + `<template shadowrootmode>` + call-site `hydrate="..."` | Accepted with `OEC9051` deprecation warning until Beta 5 / 1.0 RC; remove with `oe migrate beta4` |
| Hand-written `<my-counter foo="1">` in routes/pages | `import MyCounter from '../components/my-counter'` and `<MyCounter foo={1} />` | Accepted with `OEC9058` deprecation warning until Beta 5 / 1.0 RC; remove with `oe migrate beta4` |
| `globalThis.Math.min(...)` / `globalThis.setInterval(...)` | `Math.min(...)` / `setInterval(...)` in scopes where the tiered allowlist admits them | Redundant prefixes strip cleanly; Tier 2 DOM globals remain fail-closed in SSR setup/render |
| `defineElement(Comp, { root: 'shadow' })` | Root `<template shadowrootmode="open">` (or `"closed"`) | `root` remains accepted during the Beta 4 window and is marked `@deprecated` |
| `defineElement(Comp, { formAssociated: true })` | `useFormInternals()` inside the component | `formAssociated` remains accepted during the Beta 4 window and is marked `@deprecated` |
| `openElement.hydrate: 'idle'` (or `'visible'` / `'only'`) | Call-site `<Counter hydrate="idle" />` (default is `'load'`) | Sidecar default continues to work with a deprecation warning; the codemod records the call-site attribute |
| Published component-package tag derived from path/hash | Explicit public `tag` via `defineElement(Comp, { tag: 'acme-counter' })` | A published live package module without an explicit tag fails closed with a located diagnostic (`code`, `loc`, `reason`, `fix`) |

`DefineElementOptions` in `@openelement/element` now accepts `tag`, `hydrate`
(default strategy), `props` (`attribute` / `reflect`) and `island`; `root` and
`formAssociated` stay accepted and deprecated in JSDoc. Standalone
`defineElement` also works with zero-config components whose root is a native
`<template shadowrootmode>` element, and `props: { x: { reflect: true } }`
reflection is preserved in the generated element descriptor.

## Step-by-step migration

1. **Upgrade the packages together.** Install matching
   `@openelement/element` and `@openelement/router` Beta 4 versions. The
   component-package ABI stays at v1 (`componentManifest` schemaVersion 1 /
   abiVersion 1); precompiled Beta 3 component packages remain consumable
   under the ADR-0186 runtime-version range.
2. **Run the codemod in dry-run mode.** Inspect the unified diff before
   writing:

   ```sh
   oe migrate beta4 --dry-run
   ```

   Pass explicit files or directories to limit the migration:

   ```sh
   oe migrate beta4 --dry-run app/components app/routes
   ```

3. **Apply the codemod.**

   ```sh
   oe migrate beta4 app
   ```

   Or capture the machine-readable report while applying:

   ```sh
   oe migrate beta4 --json app
   ```

4. **Review TODOs.** Whenever the codemod cannot encode a non-default
   hydration strategy at a call site (for example no call site was found in
   the migrated paths, or `hydrate: 'media'` / `'none'` has no call-site
   spelling), it leaves a `// TODO(openelement beta4): ...` comment in the
   component file and a structured entry in the JSON report's `todos` array. It
   never silently drops the semantic.
5. **Migrate published component packages explicitly.** A live package module
   declares its public tag with Layer-2 `defineElement`:

   ```tsx
   export default defineElement(Counter, {
     tag: 'acme-counter',
     props: { start: { reflect: true } },
   });
   ```

   A live module missing that explicit tag fails the package build with
   `OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED` and a located diagnostic.
6. **Verify.** Run the app's typecheck and tests, then `oe build`. A migrated
   app emits no `OEC9051` (sidecar) or `OEC9058` (hand-written tag) deprecation
   warnings; run `oe doctor --strict` to confirm zero remaining sidecars.
7. **Remove the sidecar window after Beta 5 / 1.0 RC.** The dual-track window
   ends with Beta 5 / 1.0 RC: sidecars, hand-written live island tags and the
   deprecated `defineElement` `root` / `formAssociated` options are removed
   then. Migration must be complete before that release; no later compatibility
   track is promised.

## Codemod behavior and JSON schema

`oe migrate beta4 [--dry-run] [--json] [paths...]` rewrites code through the
TypeScript AST (never regexes) and is idempotent: running it twice reports no
changes and leaves bytes untouched. With no paths it scans the project source
tree (excluding build output and `node_modules`).

- **Sidecar migration:** removes `export const openElement = { ... }`; adds
  one side-effect `import './x.css'` per `styles` entry; wraps the component's
  root JSX in `<template shadowrootmode="open">` (or `"closed"`, forwarding
  `shadowrootdelegatesfocus`); records non-default `hydrate` (`idle`,
  `visible`, `only`) as a call-site `hydrate="..."` attribute on every
  `<tag>` usage it rewrites, or emits a TODO comment plus report entry when it
  cannot.
- **Tag rewrite:** resolves hand-written `<my-counter foo="1">` tags against
  local live components using the B4-03 deterministic tag resolver, adds a
  relative JSX import (`import MyCounter from '../components/my-counter'`) and
  rewrites the call site to `<MyCounter foo={1} />` (numeric/boolean string
  attributes become typed JSX expressions). Third-party and unknown tags are
  left untouched.
- **Global stripping:** reduces `globalThis.<global>` to `<global>` only for
  the B4-02a Tier 1 / Tier 2 allowlist and only in scopes where the compiler
  admits the global. Shadowed bindings and Tier 2 DOM globals in SSR setup or
  render expressions keep their `globalThis.` prefix.
- **Outputs:** `--dry-run` prints a unified diff and writes nothing; `--json`
  prints one stable `openelement.migrate/1` document on stdout:

  ```json
  {
    "schemaVersion": "openelement.migrate/1",
    "files": [
      {
        "file": "app/components/my-counter.tsx",
        "changes": [
          { "kind": "remove-sidecar", "file": "app/components/my-counter.tsx", "line": 3, "column": 1, "message": "..." }
        ],
        "todos": []
      }
    ]
  }
  ```

  `changes` and `todos` entries carry a `kind` / `code`, location, and
  human-readable `message`; `todos` entries also carry `reason` and `fix`.

## Compatibility and rollback matrix

| Track | During Beta 4 | After Beta 5 / 1.0 RC | Rollback path |
| --- | --- | --- | --- |
| Sidecars (`openElement`) | Accepted; `OEC9051` warning | Removed | Revert the codemod commit (git). Sidecars were supported across Beta 4, so restoring the pre-migration files is sufficient; alternatively pin the Beta 3 package line and redeploy the previous build. |
| Hand-written live tags | Accepted; `OEC9058` warning | Removed | Revert the route/component file or restore the Beta 3 tag spelling; the deterministic tag (`my-counter` vs `oe-counter`) and SSR markup are unchanged. |
| Call-site `hydrate` | Supported on live JSX call sites | Supported | Remove `hydrate` to return to the default `'load'`; restore the sidecar `hydrate` field and revert to a Beta 3 runtime if needed. |
| `defineElement` `root` / `formAssociated` | Accepted; deprecated JSDoc | Removed | Drop the option and declare `<template shadowrootmode>` / `useFormInternals()`; or pin Beta 3. |
| Native DSD root `<template shadowrootmode>` | Supported; the canonical form | Supported | Revert to the sidecar `root` form while the Beta 4 window is open. |
| Standalone zero-config (`@openelement/element/vite`) | Supported; auto-inferred liveness and deterministic tag | Supported | Wrap the component with Layer-2 `defineElement(Comp, { tag })`; standalone explicit wrappers remain supported. |
| Precompiled component package (ABI v1) | Consumable per ADR-0186; runtime version range checked | Consumable within ABI v1 | Repack against the installed `@openelement/element` version; ABI metadata is unchanged. |

Rollback is **stateless at the deployment layer**: generated HTML, custom
elements and DSD output keep the standard platform shape, and no server-side
data format or ABI version changed in Beta 4. Reverting the codemod commit and
redeploying the previous application bundle restores the Beta 3 authoring
track; rolling a package back to a Beta 3-compiled artifact remains valid as
long as its declared `@openelement/element` runtime range is satisfied.
