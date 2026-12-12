# ADR-0191. Selecting the package manifest during an anchored scan

- Status: PROPOSED
- Date: 2026-12-12

## Context

The Router loads a package's `./manifest` to decide which components a page
needs. When the package has different `import` and `default` targets, looking
up `default` first can select another component list. The build can then
succeed while leaving a component empty. A second attempt with a different
target also conceals a missing file in the selected branch.

## Decision

When a scan knows the package directory, use a small, explicit contract for
the exact `./manifest` entry. This includes scans that obtain the directory
from the application.

- Prefer a plain relative JavaScript path. For a flat conditions object,
  read keys in package order. Skip `types`, `require` and `browser`. Select
  the first `node`, `import` or `default` key reached.
- Reject an unknown condition reached before selection, an array or object
  at the selected target, and unsupported path spellings such as encoded
  paths, queries and fragments. A top-level null entry closes the channel.
- Keep the selected file's load failure. Never substitute another condition
  or a conventional file for a missing declared JavaScript file.
- Keep existing workspace conventions for a walked package with no explicit
  entry. An installed TypeScript source entry may use the staged
  `manifest.js` at the walked package root when Node cannot load the source.

## Consequences

Node supports more conditional forms. Packages using those forms for this
entry may now fail the build. Publish one JavaScript target with a separate
`types` condition, as in [ADR-0187](./ADR-0187-component-package-producer-entry.md),
or supply a flat map with the intended order. Other package exports and the
unanchored legacy import path keep their existing resolution behavior.

The tests in
[island-scanner-packages.test.ts](../../packages/router/__tests__/island-scanner-packages.test.ts)
exercise the supported forms, explicit refusals and missing files across
the application, package and combined anchors. Extending this contract
would require agreement on host conditions and refresh of linked packages.
