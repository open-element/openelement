# @openelement/compiler

**Build-time TSX compiler that lowers openElement components into Declarative Shadow DOM HTML renderers and native Custom Elements with source-located `OEC*` diagnostics.**

[![npm](https://img.shields.io/npm/v/%40openelement%2Fcompiler)](https://www.npmjs.com/package/@openelement/compiler) ![Node.js 22.12+](https://img.shields.io/badge/node-%3E%3D22.12-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Compiled Grammar](https://openelement.org/guide/compiled-grammar/) · [Error Codes](https://openelement.org/errors/) · [API Reference](https://openelement.org/reference/compiler/)

## Install & standalone Vite usage

```bash
npm install @openelement/element
npm install -D @openelement/compiler
```

```ts
// vite.config.ts — use compiled Custom Elements in any Vite 8 app without Router
import { element } from '@openelement/compiler/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [element()],
});
```

When using `clientBundle: true`, install the same version of
`@openelement/element` as `@openelement/compiler`. Browser bundles can import
specialized internal factories for light DOM components and simple open
shadow roots. Server builds and precompiled component packages keep their
existing entry points. Third-party dev servers that install live styles for
hot updates must omit `clientBundle` so components keep their stylesheet
adoption path, even when they initially have no client styles.

A native JSX event listener can call `fetch` and dispatch a `new CustomEvent(...)`
directly. This applies to the listener body, including a local function used
only as a listener. Setup expressions, server rendering, refs and nested
callbacks do not inherit these globals. Local bindings still take precedence.

## Subpaths

| Subpath | Import it for |
| --- | --- |
| `@openelement/compiler` | Compiler integration for build hosts. Use `analyzeModuleSemantics` for discovery, `compileServerComponentIfAdmitted` for server components, and `compileGeneratedElementIfAdmitted` for generated elements. This entry also exposes structured diagnostics, style-edge helpers, and `stableModuleId`. |
| `@openelement/compiler/vite` | The standalone `element()` Vite plugin, which runs before Vite lowers JSX. Hosts enable the generated-element transform by supplying a tag through `generatedElementSite`. |
| `@openelement/compiler/package` | The Node.js-only producer for precompiled component packages. `buildComponentPackage({ root, outDir })` stages compiled component ESM modules, the `componentManifest` on the package `./manifest` channel, CSS assets and declaration files from an authored library (`package.json` + `src/*.tsx` + side-effect `.css` imports). Call it from the library's build script, then pack and publish with `npm`. |

### Building a component package

```ts
// scripts/build-package.mjs — the component library's own build script
import { buildComponentPackage } from '@openelement/compiler/package';

const built = buildComponentPackage({ root: process.cwd(), outDir: 'dist-package' });
console.log(`staged ${built.files.length} files, ${built.componentManifest.components.length} components`);
// publish the staged root: npm publish ./dist-package
```

The authored library's `package.json` declares its component modules in
`exports` (`"./leaf": "./src/leaf.tsx"`), each module is a named function
component (optionally with a side-effect `import './leaf.css';`), and
declarations are emitted from the typed TSX — there is no per-component table
and no hand-written published manifest. Failures are coded
`OE_COMPONENT_PACKAGE_BUILD_*` diagnostics.

Declare each local stylesheet with its own side-effect import. Within a sheet,
use data URLs, fragment references, site-root URLs supplied by the host or
remote URLs. The producer reports `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID`
for package-relative and filesystem resource references, including `@import`.

## Boundary

Compiler and Router build tooling share the Node-only package identity resolver
through the internal `@openelement/compiler/internal/package-identity` export.
Router's Native scanners read the TypeScript compiler API through the internal
`@openelement/compiler/internal/typescript` export, and its Native style passes
read PostCSS through `@openelement/compiler/internal/postcss`, so the Compiler
owns those build-time parser dependencies and a Router install without Compiler
carries none.

The standalone Vite plugin requires `vite@>=8.1.7`. The compiler API works without Vite.

Native Router applications install `@openelement/compiler` as a development
dependency. The `openElement()` plugin from `@openelement/router/vite`
uses that installation. Router reads the sidecar
declared with a plain `export const openElement = { ... }` sidecar and supplies the tag plus an optional root
hint for style scoping. The sidecar determines the emitted element's root.
Unsupported syntax in an admitted component produces a source-located
compiler diagnostic.

Compiler entry points use the TypeScript compiler API and belong in build
tooling. The browser loads the generated element module and its Element runtime.

See the [authoring guide](https://openelement.org/guide/compiled-grammar/) for
supported component syntax.

## Offline task — Repair an unsupported attribute spread

- Environment: `Node`
- Entry: `@openelement/compiler`
- Symbols: `compileGeneratedElementIfAdmitted`
- Diagnostics: `OEC9042`

In a Node build script, catch the error with code `OE_COMPILER_DIAGNOSTICS`.
Use `error.diagnostics.find(item => item.code === "OEC9042")` to locate
the spread whose keys the compiler cannot prove. To reproduce it, use
`const attrs = JSON.parse('{}')` followed by `<p {...attrs}/>`.
Use a static set of known attributes.

```js
import { compileGeneratedElementIfAdmitted } from '@openelement/compiler';
const result = compileGeneratedElementIfAdmitted(
  "export const openElement={root:'shadow'}; export default function Badge(){return <p title='ok'/>}",
  'badge.tsx', { site: { tag: 'demo-badge' } });
console.log(Boolean(result?.code));
```

Expect true. A missing result means the module was not admitted.

The installed `./agent-docs.json` index links to this task for the exact package version.

## Offline task — Build a reusable component without Router

- Environment: `Node`
- Entry: `@openelement/compiler/package`
- Symbols: `buildComponentPackage`, `componentManifest`

From a component library with a package manifest and authored TSX under
`src/`, run this ESM build script.

```js
import { buildComponentPackage } from '@openelement/compiler/package';
import { resolve } from 'node:path';
await buildComponentPackage({ root: process.cwd(), outDir: resolve('dist') });
```

Inspect the staged package's exports, declarations and CSS. Pack the staged
directory with `npm pack ./dist` and install the tarball into a clean host.
Import the library's documented component and `./manifest` entry. Verify
the tag and a property update in a browser. If the host tries to compile
TSX, check that the installed exports reference emitted JavaScript.
