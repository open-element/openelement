# @openelement/compiler

Build-time compiler for OpenElement function components authored in JSX or TSX.
It emits HTML renderers for server function components and native Custom
Elements for components admitted by the host. Generated elements include the
code to mount fresh DOM, claim server-rendered DOM, and update reactive bindings.

When using `clientBundle: true`, install the same version of
`@openelement/element` as `@openelement/compiler`. Browser bundles can import
specialized internal factories for light DOM components and simple open
shadow roots. Server builds and precompiled component packages keep their
existing entry points. Third-party dev servers that install live styles for
hot updates must omit `clientBundle` so components keep their stylesheet
adoption path, even when they initially have no client styles.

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

Applications that use Router get the compiler through
`openElement()` from `@openelement/router/vite`. Router reads the sidecar
declared with `defineIslandConfig` and supplies the tag plus an optional root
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
