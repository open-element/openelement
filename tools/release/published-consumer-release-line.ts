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

import { readStarterPnpmOverrides } from '../repo/starter-pnpm-config.ts';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve } from 'node:path';
import { formatError } from '@openelement/element';
import { runWithOutput } from '../lib/process.ts';
import { normalizeVersion } from './published-consumer-gate.ts';

/** Repository root, the default cwd for reading a release line out of git. */
const repoRoot = resolve(import.meta.dirname!, '../..');

export interface ReleaseLineStarterContract {
  readonly pin: string;
  readonly source: string;
  readonly devServer?: {
    readonly honoRange: string;
    readonly range: string;
    readonly pins: Readonly<Record<string, string>>;
  };
}

/** Where a release tree states the starter's vite pin. */
const RELEASE_LINE_TEMPLATE = 'packages/create/templates/package.json.tmpl';
const WORKSPACE_TEMPLATE = 'packages/create/templates/pnpm-workspace.yaml.tmpl';
const VERSION_SOURCE = 'packages/create/src/version.ts';
export const DEV_SERVER_PACKAGE = '@hono/vite-dev-server';

interface StarterManifest {
  packageManager?: string;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, unknown>;
  resolutions?: Record<string, string>;
}

function qualifiedOverrides(pins: Readonly<Record<string, string>>, separator: string) {
  return Object.fromEntries(
    Object.entries(pins).map(([name, version]) => [
      `${DEV_SERVER_PACKAGE}${separator}${name}`,
      version,
    ]),
  );
}

/** Read the tagged literal without running an older release's source code. */
function readTaggedDevServerPins(source: string, record: string): Record<string, string> {
  const module = ts.createSourceFile(
    record,
    source,
    ts.ScriptTarget.ESNext,
    false,
    ts.ScriptKind.TS,
  );
  const declaration = module.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((variable) => variable.name.getText(module) === 'DEV_SERVER_DEPENDENCY_OVERRIDES');
  const initializer = declaration?.initializer;
  const pins = initializer && ts.isAsExpression(initializer) ? initializer.expression : initializer;
  if (!pins || !ts.isObjectLiteralExpression(pins) || pins.properties.length === 0) {
    throw new Error(`${record} does not declare literal dev-server overrides`);
  }
  return Object.fromEntries(
    pins.properties.map((property) => {
      if (
        !ts.isPropertyAssignment(property) ||
        !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ||
        !ts.isStringLiteral(property.initializer) ||
        !/^\d+\.\d+\.\d+$/.test(property.initializer.text)
      ) {
        throw new Error(`${record} contains an invalid dev-server override`);
      }
      return [property.name.text, property.initializer.text];
    }),
  );
}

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
export async function releaseLineStarterContract(
  version: string,
  cwd: string = repoRoot,
): Promise<ReleaseLineStarterContract> {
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
  let manifest: StarterManifest;
  try {
    manifest = JSON.parse(result.stdout) as typeof manifest;
  } catch (error) {
    throw new Error(`${record} is unparseable: ${formatError(error)}`);
  }
  const pin = manifest.devDependencies?.vite;
  if (typeof pin !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin)) {
    throw new Error(
      `${record} does not pin an exact vite version (devDependencies.vite=${pin ?? '<missing>'}); ` +
        `the release line for ${version} cannot be read. Releases before alpha.15 shipped the ` +
        'retired Vite+ catalog form, whose starter carried no vite devDependency of its own.',
    );
  }
  const workspace = await runWithOutput(
    'git',
    ['ls-tree', '--name-only', tag, '--', WORKSPACE_TEMPLATE],
    {
      cwd,
    },
  );
  if (!workspace.success)
    throw new Error(`unable to inspect ${tag} workspace template: ${workspace.stderr}`);
  if (workspace.stdout.trim() === '') {
    if (manifest.overrides?.[DEV_SERVER_PACKAGE] !== undefined) {
      throw new Error(`${tag} declares dev-server overrides but has no pnpm workspace template`);
    }
    return { pin, source: record };
  }
  const versionRecord = `${tag}:${VERSION_SOURCE}`;
  const versionSource = await runWithOutput('git', ['show', versionRecord], { cwd });
  if (!versionSource.success)
    throw new Error(`unable to read ${versionRecord}: ${versionSource.stderr}`);
  const range = manifest.devDependencies?.[DEV_SERVER_PACKAGE];
  const honoRange = manifest.devDependencies?.hono;
  if (!range || !honoRange) throw new Error(`${record} has no dev-server and Hono ranges`);
  const pins = readTaggedDevServerPins(versionSource.stdout, versionRecord);
  return { pin, source: record, devServer: { honoRange, range, pins } };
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
  const devServer = releaseVite.devServer;
  if (devServer) {
    if (
      devDependencies[DEV_SERVER_PACKAGE] !== devServer.range ||
      devDependencies.hono !== devServer.honoRange
    ) {
      throw new Error(
        `${context} has dev-server or Hono ranges different from ${releaseVite.source}`,
      );
    }
    if (!isDeepStrictEqual(manifest.overrides?.[DEV_SERVER_PACKAGE], devServer.pins)) {
      throw new Error(
        `${context} has npm dev-server overrides different from ${releaseVite.source}`,
      );
    }
    const resolutions = qualifiedOverrides(devServer.pins, '/');
    if (!isDeepStrictEqual(manifest.resolutions, resolutions)) {
      throw new Error(
        `${context} has Yarn dev-server resolutions different from ${releaseVite.source}`,
      );
    }
  }
  if (manifestText.includes('catalog:')) {
    throw new Error(
      `${context} carries a pnpm-only \`catalog:\` specifier; the neutral scaffold resolves ` +
        'through ordinary registry specifiers',
    );
  }
}

/**
 * The whole neutrality contract for one scaffolded starter directory: manifest
 * form plus the workspace settings carried by the tagged release. Both entry surfaces call
 * this single function, so the matrix and the smoke can never disagree about
 * what the shipped form is. Both also resolve `releaseVite` from the release
 * they are qualifying, so neither compares a published artifact with this
 * checkout's toolchain (#1717).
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
  const devServer = releaseVite.devServer;
  if (!devServer) {
    try {
      await readFile(join(starterDir, 'pnpm-workspace.yaml'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return;
      throw error;
    }
    throw new Error(`${context} ships a pnpm-workspace.yaml absent from ${releaseVite.source}`);
  }
  const expected = qualifiedOverrides(devServer.pins, '>');
  const actual = await readStarterPnpmOverrides(starterDir, context, expected);
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${context} has pnpm overrides different from ${releaseVite.source}`);
  }
}
