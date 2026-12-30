/**
 * The managed `@openelement/*` peers of a generated component package — ONE
 * owner for both sides of the same contract:
 *
 * - the import rule (`module-compilation.ts`) admits a bare import of a managed
 *   package WITHOUT a source `package.json` declaration, because the generated
 *   package declares it as a `peerDependencies` range;
 * - the generated `package.json` (`publish-manifest.ts`) declares exactly
 *   those packages, over the compatibility range computed from the exact
 *   runtime version the producer resolved.
 *
 * A second hand-written list on either side used to drift: an import the rule
 * admitted but the published manifest did not declare (or the reverse) produced
 * a package that either missed a required peer or refused a legal import.
 *
 * Only `@openelement/element` is a managed peer. `@openelement/protocol` and
 * `@openelement/compiler` are not published in the Beta 3 three-package
 * closure, so they are never peers of a generated component package: the
 * ordinary bare-import declaration rule applies to them, and the staged-tree
 * guard refuses any protocol/compiler reference in published files.
 */

import { runtimeVersionRange } from '../semantic-ir/generated-element/component-package-manifest.ts';

/** The managed `@openelement/*` peers every generated component package declares. */
export const MANAGED_PEER_PACKAGES = ['@openelement/element'] as const;

/** One managed peer package name. */
export type ManagedPeerPackage = (typeof MANAGED_PEER_PACKAGES)[number];

/** The exact installed versions of every managed peer, keyed by package name. */
export type ManagedPeerVersions = Readonly<Record<ManagedPeerPackage, string>>;

/**
 * The generated package's `peerDependencies` block: one compatible runtime
 * range per managed peer, computed by the SAME `runtimeVersionRange` function
 * the consumer manifest validator uses so `peerDependencies` and
 * `readComponentManifest` cannot disagree. Derived from
 * {@linkcode MANAGED_PEER_PACKAGES} so the import rule and the published
 * manifest also cannot name different sets. The manifest document itself keeps
 * the exact compiled-against `runtime.version` fact.
 */
export function managedPeerDependencies(
  versions: ManagedPeerVersions,
): Record<ManagedPeerPackage, string> {
  const dependencies = {} as Record<ManagedPeerPackage, string>;
  for (const name of MANAGED_PEER_PACKAGES)
    dependencies[name] = runtimeVersionRange(versions[name]);
  return dependencies;
}
