/**
 * `@openelement/compiler/package` — the supported producer entry for
 * precompiled component packages (ADR-0187, task A18-04 I1).
 *
 * One programmatic, Node-only build entry: given a component library's authored
 * root (its `package.json` + `src/*.tsx` + side-effect `.css` imports), stage a
 * publishable package — compiled component ESM modules, a `componentManifest`
 * on the existing `./manifest` channel, CSS assets and declaration files — with
 * the SAME compiler entry the build plugins call, the SAME frozen ABI metadata
 * the consumer validator reads, and the SAME package `exports`/`files` channel:
 *
 *   import { buildComponentPackage } from '@openelement/compiler/package';
 *
 *   const built = buildComponentPackage({
 *     root: process.cwd(),
 *     outDir: 'dist-package',
 *   });
 *   // publish: npm publish ./dist-package (the producer never publishes)
 *
 * The entry stages; it never packs, publishes, writes a registry entry, or
 * re-implements compilation. Follows the author contract and the fail-closed
 * diagnostics family (see {@link COMPONENT_PACKAGE_BUILD_DIAGNOSTIC}).
 */

export {
  buildComponentPackage,
  type BuiltComponentModule,
  type BuiltComponentPackage,
  type ComponentPackageBuildOptions,
} from './internal/compiler/component-package-build/build.ts';
export {
  COMPONENT_PACKAGE_BUILD_DIAGNOSTIC,
  ComponentPackageBuildError,
  type ComponentPackageBuildDiagnosticCode,
} from './internal/compiler/component-package-build/diagnostics.ts';
export type { ComponentManifest } from '@openelement/protocol/manifest';
