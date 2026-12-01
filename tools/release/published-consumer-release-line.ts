/**
 * published-consumer-release-line.ts — the release-line vite-pin reader and the
 * scaffold package-manager-neutrality guards of
 * tools/release/published-consumer-qualification.ts.
 *
 * The release line is read from the release tag's own copy of the create
 * template (fails closed when a checkout cannot read it); the shipped form is
 * then checked to be package-manager neutral before install, so the matrix and
 * the smoke can never disagree about what the scaffold is.
 */

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { formatError } from '@openelement/element';
import { runWithOutput } from '../lib/process.ts';
import { normalizeVersion } from './published-consumer-gate.ts';

/** Repository root, the default cwd for reading a release line out of git. */
const repoRoot = resolve(import.meta.dirname!, '../..');

export interface ReleaseLineVitePin {
  readonly pin: string;
  readonly source: string;
}

/** Where a release tree states the starter's vite pin. */
const RELEASE_LINE_TEMPLATE = 'packages/create/templates/package.json.tmpl';

/** The per-package release tag; older umbrella tags lack a starter Vite pin. */
function releaseLineTag(version: string): string {
  return `create-v${normalizeVersion(version)}`;
}

/**
 * Read the starter vite pin `version`'s release carried, from the release tag's
 * own copy of the create template.
 *
 * Fails closed. A release line that cannot be read from this checkout is
 * neither a pass nor a refutation of the artifact — it is the absence of the
 * record the qualification needs, and the throw names the fetch that restores
 * it. Passing such a checkout through would be the `catch { return false }`
 * shape this module exists to prevent, one level up.
 */
export async function releaseLineVitePin(
  version: string,
  cwd: string = repoRoot,
): Promise<ReleaseLineVitePin> {
  const tag = releaseLineTag(version);
  const record = `${tag}:${RELEASE_LINE_TEMPLATE}`;
  const result = await runWithOutput('git', ['show', record], { cwd });
  if (!result.success) {
    const reason = (result.stderr.trim() || `git show exited ${result.code}`).split('\n')[0];
    throw new Error(
      `no release-line record for ${version}: ${tag} (${reason}). A published starter is ` +
        `qualified against the vite pin ${tag} carries, so a checkout without that tag cannot ` +
        'judge it. Fetch the release tags (git fetch --tags origin) and re-run.',
    );
  }
  let manifest: { devDependencies?: Record<string, string> };
  try {
    manifest = JSON.parse(result.stdout) as typeof manifest;
  } catch (error) {
    throw new Error(`${record} is unparseable: ${formatError(error)}`);
  }
  const pin = manifest.devDependencies?.vite;
  if (typeof pin !== 'string' || !/^\d+\.\d+\.\d+/.test(pin)) {
    throw new Error(
      `${record} does not pin an exact vite version (devDependencies.vite=${pin ?? '<missing>'}); ` +
        `the release line for ${version} cannot be read. Releases before alpha.15 shipped the ` +
        'retired Vite+ catalog form, whose starter carried no vite devDependency of its own.',
    );
  }
  return { pin, source: record };
}

// ---------------------------------------------------------------------------
// Scaffold package-manager-neutrality guard
// ---------------------------------------------------------------------------
// Check the shipped form before install: catalog specifiers, a packageManager,
// or a pnpm workspace file would make the starter dependent on pnpm.

/**
 * Assert a scaffolded starter's package.json is the package-manager-neutral
 * form. Pure (text in, verdict out) so both entry surfaces — the qualification
 * matrix and the exact-version smoke — funnel their scaffold reads through one
 * check, and the tests can drive it directly.
 *
 * `releaseVite` is the pin the scaffold's OWN release carried
 * ({@link releaseLineVitePin}), not this checkout's: the caller owns which
 * release is under qualification, and the exactness of the check belongs to
 * that release's record rather than to a default (#1717).
 */
export function assertPackageManagerNeutralManifest(
  manifestText: string,
  context: string,
  releaseVite: ReleaseLineVitePin,
): void {
  let manifest: { packageManager?: string; devDependencies?: Record<string, string> };
  try {
    manifest = JSON.parse(manifestText) as typeof manifest;
  } catch {
    throw new Error(`${context} package.json is unparseable`);
  }
  const devDependencies = manifest.devDependencies ?? {};
  // The scaffold's vite is its own devDependency now (no catalog owns it), and
  // it must be the version that release's own toolchain carried: the generated
  // project builds through the router's Vite plugin, so a drift or a range is a
  // second vite tree in the consumer.
  if (devDependencies.vite !== releaseVite.pin) {
    throw new Error(
      `${context} is not the package-manager-neutral form: devDependency vite=` +
        `${devDependencies.vite ?? '<missing>'}, expected the release's starter pin ` +
        `${releaseVite.pin} (${releaseVite.source})`,
    );
  }
  if (devDependencies['vite-plus'] !== undefined) {
    throw new Error(
      `${context} still declares the retired Vite+ dependency: vite-plus=` +
        `${devDependencies['vite-plus']} (the Vite+ catalog form is retired)`,
    );
  }
  if (manifest.packageManager !== undefined) {
    throw new Error(
      `${context} pins a package manager (packageManager=${manifest.packageManager}); the ` +
        'neutral scaffold declares none so the first install decides',
    );
  }
  if (manifestText.includes('catalog:')) {
    throw new Error(
      `${context} carries a pnpm-only \`catalog:\` specifier; the neutral scaffold resolves ` +
        'through ordinary registry specifiers',
    );
  }
}

/** Reject a shipped workspace file before a package manager reports a misleading resolver error. */
export async function assertStarterShipsNoWorkspaceFile(
  starterDir: string,
  context: string,
): Promise<void> {
  let shipped: string | null = null;
  try {
    shipped = await readFile(join(starterDir, 'pnpm-workspace.yaml'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
  if (shipped !== null) {
    throw new Error(
      `${context} ships a pnpm-workspace.yaml; the package-manager-neutral scaffold must ` +
        `carry no pnpm-specific file (the Vite+ catalog form is retired):\n${shipped.slice(0, 200)}`,
    );
  }
}

/**
 * The whole neutrality contract for one scaffolded starter directory: manifest
 * form plus the absence of a shipped workspace file. Both entry surfaces call
 * this single function, so the matrix and the smoke can never disagree about
 * what the shipped form is. Both also resolve `releaseVite` from the release
 * they are qualifying, so neither compares a published artifact with this
 * checkout's toolchain (#1717).
 */
export async function assertStarterIsPackageManagerNeutral(
  starterDir: string,
  context: string,
  releaseVite: ReleaseLineVitePin,
): Promise<void> {
  let manifestText: string;
  try {
    manifestText = await readFile(join(starterDir, 'package.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new Error(`${context} has no package.json at ${starterDir}`);
    }
    throw error;
  }
  assertPackageManagerNeutralManifest(manifestText, context, releaseVite);
  await assertStarterShipsNoWorkspaceFile(starterDir, context);
}
