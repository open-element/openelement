# ADR-0187: The supported producer entry for precompiled component packages

- Status: **ACCEPTED / AMENDED**
- Date: 2026-11-30
- Authority: A18-04 I1. The 2026-12-01 amendment confirmed stock Router discovery and validation.

## Decision

**D-1. Stage packages through `@openelement/compiler/package`.** The synchronous [Node entry](../../packages/compiler/src/package.ts) builds a publishable directory. Packing, registry publication and signing remain separate operations.

```ts
import { buildComponentPackage } from '@openelement/compiler/package';

const built = buildComponentPackage({
  root: process.cwd(),
  outDir: 'dist-package',
});
```

The optional `tsconfig` defaults to the project's `tsconfig.json` when present. The result includes `packageRoot`, `packageJson`, `componentManifest`, `files` and `modules`.

**D-2. Derive identity from source exports.** Map `./<subpath>` to `./src/<subpath>.tsx` or `.` to `./src/index.tsx`. Reserve `./manifest` for metadata. Empty component sets, duplicate sources, non-string targets, paths outside `src/` and mismatched stems fail validation. Each named export yields one [ABI row](./ADR-0186-component-abi-metadata-and-version-range.md).

**D-3. Share the application compiler.** `analyzeGeneratedComponentModule` and `compileGeneratedRecipeModuleIfAdmitted` produce the JavaScript copied into `dist/<subpath>.js` with a trailing newline. Rows preserve the compiler's entry names and class candidates, list `mount`, `claim` and `ssr`, and label the source as `<file>#<export>`.

**D-4. Import styles for their side effects.** A local `import './leaf.css'` publishes the sheet unchanged under `styles/` relative to `src/`. Rows retain first occurrence order for cascade consistency. Exports expose the source-relative and `./styles/` keys. Conflicting keys, missing or escaping paths, bindings, dynamic imports and re-exports fail with `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID`.

Each sheet can use data URLs, fragment references, site-root URLs supplied by the host and remote URLs. The producer reports `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID` for package-relative or filesystem references inside a sheet, including `@import`, `url()` and string-based image URLs. Authors can declare another local stylesheet with a side-effect import in the component module. Router's existing stylesheet pipeline owns asset emission.

**D-5. Emit the declaration closure.** TypeScript uses the author's configuration or synthesized ES2022, ESNext, bundler and `react-jsx` defaults with `@openelement/element` as JSX source. The producer supplies ambient CSS types, strips CSS imports from declarations, rewrites relative TypeScript specifiers to `.js` and mirrors the source tree under `dist/`. The manifest declaration references `@openelement/protocol/manifest`.

**D-6. Generate the distribution manifest.** Carry allowlisted package identity fields and non-framework dependencies. Generate ESM exports, `./manifest`, `dist` and `styles` file entries, CSS side effects and exact Element and protocol peers. Exclude private flags, scripts, development dependencies and source targets. Check the staged tree for missing targets, raw TypeScript sources and machine-specific paths.

**D-7. Validate before replacement.** `witnessComponentEntry` checks staged JavaScript bytes. `readComponentManifest` checks the in-memory document against package and staging facts. The [builder](../../packages/compiler/src/internal/compiler/component-package-build/build.ts) moves previous output aside, renames the validated tree into place and attempts to restore the backup if replacement fails.

**D-8. Preserve diagnostic ownership.** `OE_COMPONENT_PACKAGE_BUILD_*` covers producer failures in discovery, dependencies, styles, declarations, validation and staging. Authored compiler errors retain their original codes and spans.

**D-9. Package self-contained modules.** Multiple exports share one module's code and style facts. Relative type imports ship with their declaration closure. Relative value imports require runtime graph linking and are rejected in v1.

## Consequences and verification

Deriving metadata from compiler output removes a second source of truth for entry names and styles. The exact runtime pin requires rebuilding on each Element release. Declaration transforms must be checked when TypeScript changes.

The `@openelement/tools-repo` task `component-package:build:check` runs the [producer tests](../../packages/compiler/__tests__/component-package-build/). The [packed fixture](../../tests/fixtures/abi-package/build-fixture.ts) uses this entry to exercise the resulting tarball through the stock Router consumer.
