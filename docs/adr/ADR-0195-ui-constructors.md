# ADR-0195: Register prebuilt UI elements through native registries

> **PARTIALLY SUPERSEDED（Beta 3，2026-12-27）**：`@openelement/ui` 自 Beta 3
> 起停发，本记录仅保留为已发布版本的契约记录。见
> [ADR-0205](./ADR-0205-beta3-three-package-topology.md)。

- Status: ACCEPTED
- Date: 2026-12-15

The six UI subpaths already ship named JavaScript constructors alongside
authored defaults. Published TypeScript consumers cannot import those names.
Support the named constructors in packed declarations. Preserve the authored
defaults for Router and keep SSR bindings out of the public type surface.

Like Lit's class-only imports, importing a constructor leaves registration
to the caller. Use CustomElementRegistry.define directly. This allows local
and global definitions without an additional wrapper or a registry polyfill.
No new runtime dependency or UI stability guarantee follows.

The compiler already resolves attributes and property-only channels.
Include property-only descriptors in the package manifest so CEM fields and
the packed constructor instance type can reflect them without inventing
attributes. Check the installed subpaths and CEM together.
