/**
 * published-consumer-release-line.ts — the release-line vite-pin reader and the
 * scaffold package-manager-neutrality guards of
 * tools/release/published-consumer-qualification.ts.
 *
 * The release line is read from the release tag's own copy of the create
 * template (fails closed when a checkout cannot read it); the shipped form is
 * then checked against that template before the starter is installed.
 */

import { readStarterPnpmOverrides } from './starter-pnpm-config.ts';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { isDeepStrictEqual } from 'node:util';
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
  readonly devServer: {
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
  dependencies?: Record<string, string>;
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
function readTaggedDevServer(
  source: string,
  record: string,
): ReleaseLineStarterContract['devServer'] {
  const module = ts.createSourceFile(
    record,
    source,
    ts.ScriptTarget.ESNext,
    false,
    ts.ScriptKind.TS,
  );
  const declarations = module.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations);
  const valueOf = (name: string) =>
    declarations.find((item) => item.name.getText(module) === name)?.initializer;
  const range = (name: string) => {
    const value = valueOf(name);
    if (!value || !ts.isStringLiteral(value) || !/^(?:\^|>=)\d+\.\d+\.\d+$/.test(value.text)) {
      throw new Error(`${record} does not declare a literal starter range for ${name}`);
    }
    return value.text;
  };
  const initializer = valueOf('DEV_SERVER_DEPENDENCY_OVERRIDES');
  const pins = initializer && ts.isAsExpression(initializer) ? initializer.expression : initializer;
  if (!pins || !ts.isObjectLiteralExpression(pins) || pins.properties.length === 0) {
    throw new Error(`${record} does not declare literal dev-server overrides`);
  }
  return {
    range: range('DEV_SERVER_STARTER_PIN'),
    honoRange: range('HONO_STARTER_PIN'),
    pins: Object.fromEntries(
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
    ),
  };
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
  const pin = manifest.devDependencies?.vite;
  if (typeof pin !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin)) {
    throw new Error(
      `${record} does not pin an exact vite version (devDependencies.vite=${pin ?? '<missing>'}); ` +
        `the release line for ${version} cannot be read.`,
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
    throw new Error(`${tag} has no pnpm workspace template`);
  }
  const versionRecord = `${tag}:${VERSION_SOURCE}`;
  const versionSource = await runWithOutput('git', ['show', versionRecord], { cwd });
  if (!versionSource.success)
    throw new Error(`unable to read ${versionRecord}: ${versionSource.stderr}`);
  // The tagged source owns these ranges. The template can contain unresolved
  // tokens, so compare the rendered starter against the tag's literal values.
  return {
    pin,
    source: record,
    ...(manifest.dependencies?.['@openelement/router']?.startsWith('>=')
      ? { frameworkRange: '>=' as const }
      : {}),
    devServer: readTaggedDevServer(versionSource.stdout, versionRecord),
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
  const devServer = releaseVite.devServer;
  if (
    devDependencies[DEV_SERVER_PACKAGE] !== devServer.range ||
    devDependencies.hono !== devServer.honoRange
  ) {
    throw new Error(
      `${context} has dev-server or Hono ranges different from ${releaseVite.source}`,
    );
  }
  if (!isDeepStrictEqual(manifest.overrides?.[DEV_SERVER_PACKAGE], devServer.pins)) {
    throw new Error(`${context} has npm dev-server overrides different from ${releaseVite.source}`);
  }
  const resolutions = qualifiedOverrides(devServer.pins, '/');
  if (!isDeepStrictEqual(manifest.resolutions, resolutions)) {
    throw new Error(
      `${context} has Yarn dev-server resolutions different from ${releaseVite.source}`,
    );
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
 * form plus the workspace settings carried by the tagged release (#1717).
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
  const expected = qualifiedOverrides(devServer.pins, '>');
  const actual = await readStarterPnpmOverrides(starterDir, context, expected);
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${context} has pnpm overrides different from ${releaseVite.source}`);
  }
}

export function normalizeVersion(version: string): string {
  return version.startsWith('v') ? version.slice(1) : version;
}
