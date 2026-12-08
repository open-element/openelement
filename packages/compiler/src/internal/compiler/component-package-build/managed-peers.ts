/**
 * The managed `@openelement/*` peers of a generated component package — ONE
 * owner for both sides of the same contract:
 *
 * - the import rule (`module-compilation.ts`) admits a bare import of any
 *   managed package WITHOUT a source `package.json` declaration, because the
 *   generated package pins it exactly;
 * - the generated `package.json` (`publish-manifest.ts`) declares exactly
 *   those packages, at the versions the producer build resolved.
 *
 * A second hand-written list on either side used to drift: an import the rule
 * admitted but the published manifest did not pin (or the reverse) produced a
 * package that either installed an unpinned peer or refused a legal import.
 */

/** The managed `@openelement/*` peers every generated component package pins exactly. */
export const MANAGED_PEER_PACKAGES = ['@openelement/element', '@openelement/protocol'] as const;

/** One managed peer package name. */
export type ManagedPeerPackage = (typeof MANAGED_PEER_PACKAGES)[number];

/** The exact installed versions of every managed peer, keyed by package name. */
export type ManagedPeerVersions = Readonly<Record<ManagedPeerPackage, string>>;

/**
 * The generated package's `peerDependencies` block: one exact pin per managed
 * peer, derived from {@linkcode MANAGED_PEER_PACKAGES} so the import rule and
 * the published manifest cannot name different sets.
 */
export function managedPeerDependencies(
  versions: ManagedPeerVersions,
): Record<ManagedPeerPackage, string> {
  const dependencies = {} as Record<ManagedPeerPackage, string>;
  for (const name of MANAGED_PEER_PACKAGES) dependencies[name] = versions[name];
  return dependencies;
}
