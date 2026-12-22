/**
 * published-consumer-release-line.ts — the release-line vite-pin reader and the
 * scaffold package-manager-neutrality guards of
 * tools/release/published-consumer-qualification.ts.
 *
 * The release line is read from the release tag's own copy of the create
 * template (fails closed when a checkout cannot read it); the shipped form is
 * then checked against that template before the starter is installed.
 */

import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { formatError } from '@openelement/element';
import { runWithOutput } from '../lib/node-command.ts';
import { releaseTag } from '../lib/version.ts';

/** Repository root, the default cwd for reading a release line out of git. */
const repoRoot = resolve(import.meta.dirname!, '../..');

export interface ReleaseLineStarterContract {
  readonly frameworkRange?: '>=';
  readonly pin: string;
  readonly source: string;
}

/** Where a release tree states the starter's vite pin. */
const RELEASE_LINE_TEMPLATE = 'packages/create/templates/package.json.tmpl';

interface StarterManifest {
  dependencies?: Record<string, string>;
  packageManager?: string;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, unknown>;
  resolutions?: Record<string, string>;
}

function assertStandalone(manifest: StarterManifest, context: string): void {
  for (const name of ['hono', '@hono/vite-dev-server']) {
    if (manifest.dependencies?.[name] || manifest.devDependencies?.[name])
      throw new Error(`${context} declares an unexpected dev-server dependency: ${name}`);
  }
  if (manifest.overrides !== undefined || manifest.resolutions !== undefined)
    throw new Error(`${context} contains package manager overrides`);
}

/**
 * Pre-Beta1 starter templates pinned the Hono dev-server and npm/Yarn
 * overrides; Beta1 ships the package-manager-neutral starter instead. Keep the
 * historical record readable so an old tag fails with its actual reason rather
 * than looking like a malformed current starter.
 */
function preBeta1StarterShape(manifest: StarterManifest): string | null {
  const legacy = [
    ...['@hono/vite-dev-server', 'hono'].filter(
      (name) =>
        manifest.dependencies?.[name] !== undefined ||
        manifest.devDependencies?.[name] !== undefined,
    ),
    ...(manifest.overrides !== undefined ? ['npm overrides'] : []),
    ...(manifest.resolutions !== undefined ? ['Yarn resolutions'] : []),
  ];
  return legacy.length > 0 ? legacy.join(', ') : null;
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
export async function releaseLineStarterContract(
  version: string,
  cwd: string = repoRoot,
): Promise<ReleaseLineStarterContract> {
  const tag = releaseTag(normalizeVersion(version));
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
  let manifest: StarterManifest;
  try {
    manifest = JSON.parse(result.stdout) as typeof manifest;
  } catch (error) {
    throw new Error(`${record} is unparseable: ${formatError(error)}`);
  }
  const legacy = preBeta1StarterShape(manifest);
  if (legacy !== null) {
    throw new Error(
      `${record} is a pre-Beta1 starter template (${legacy}): this verifier qualifies only the ` +
        'Beta1+ package-manager-neutral starter. Qualify a pre-Beta1 release with the verifier ' +
        'from its own tag instead of applying the Beta1 starter contract to it.',
    );
  }
  const pin = manifest.devDependencies?.vite;
  if (typeof pin !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin)) {
    throw new Error(
      `${record} does not pin an exact vite version (devDependencies.vite=${pin ?? '<missing>'}); ` +
        `the release line for ${version} cannot be read.`,
    );
  }
  assertStandalone(manifest, record);
  return {
    pin,
    source: record,
    ...(manifest.dependencies?.['@openelement/router']?.startsWith('>=')
      ? { frameworkRange: '>=' as const }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Scaffold package-manager-neutrality guard
// ---------------------------------------------------------------------------
// Check the shipped form and versioned manager settings before installation.

/**
 * Assert a scaffolded starter's package.json is the package-manager-neutral
 * form. Pure (text in, verdict out) so both entry surfaces — the qualification
 * matrix and the exact-version smoke — funnel their scaffold reads through one
 * check, and the tests can drive it directly.
 *
 * `releaseVite` is the pin the scaffold's OWN release carried
 * ({@link releaseLineStarterContract}), not this checkout's: the caller owns which
 * release is under qualification, and the exactness of the check belongs to
 * that release's record rather than to a default (#1717).
 */
export function assertPackageManagerNeutralManifest(
  manifestText: string,
  context: string,
  releaseVite: ReleaseLineStarterContract,
): void {
  let manifest: StarterManifest;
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
  assertStandalone(manifest, context);
  if (manifestText.includes('catalog:')) {
    throw new Error(
      `${context} carries a pnpm-only \`catalog:\` specifier; the neutral scaffold resolves ` +
        'through ordinary registry specifiers',
    );
  }
}

/**
 * The whole neutrality contract for one scaffolded starter directory: manifest
 * form and absence of package manager configuration.
 */
export async function assertStarterIsPackageManagerNeutral(
  starterDir: string,
  context: string,
  releaseVite: ReleaseLineStarterContract,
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
  if ((await readdir(starterDir)).includes('pnpm-workspace.yaml'))
    throw new Error(`${context} ships a pnpm-workspace.yaml`);
}

export function normalizeVersion(version: string): string {
  return version.startsWith('v') ? version.slice(1) : version;
}
