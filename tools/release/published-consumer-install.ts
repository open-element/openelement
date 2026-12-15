import { existsSync } from 'node:fs';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { findPackageJSON } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertStarterIsPackageManagerNeutral,
  DEV_SERVER_PACKAGE,
  type ReleaseLineStarterContract,
} from './published-consumer-release-line.ts';

const FRAMEWORK_PACKAGES = ['@openelement/router', '@openelement/element'] as const;

/** Prove the tagged ranges first, then qualify the requested versions. */
export async function preparePublishedStarter(
  starter: string,
  context: string,
  version: string,
  release: ReleaseLineStarterContract,
): Promise<string> {
  await assertStarterIsPackageManagerNeutral(starter, context, release);
  const path = join(starter, 'package.json');
  const manifest = JSON.parse(await readFile(path, 'utf8')) as {
    dependencies: Record<string, string>;
  };
  for (const name of FRAMEWORK_PACKAGES) {
    const actual = manifest.dependencies?.[name];
    const expected = (release.frameworkRange ?? '^') + version;
    if (actual !== expected) {
      throw new Error(
        `${context} dependency ${name}=${actual ?? '<missing>'}, expected ${expected}`,
      );
    }
    manifest.dependencies[name] = version;
  }
  const pinnedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(path, pinnedManifest);
  return pinnedManifest;
}

async function assertInstalledVersion(name: string, from: URL, expected: string): Promise<string> {
  const path = findPackageJSON(name, from);
  if (!path) throw new Error(`Cannot resolve ${name} from ${from.pathname}`);
  const manifest = JSON.parse(await readFile(path, 'utf8')) as { version?: unknown };
  if (manifest.version !== expected) {
    throw new Error(
      `Resolved ${name}@${manifest.version} from ${from.pathname}; expected ${expected}`,
    );
  }
  return path;
}

/** Use the runtime manifest for a deployment that installs only production dependencies. */
export function runtimeOnlyStarterManifest(manifest: string): string {
  const { devDependencies: _devDependencies, ...runtime } = JSON.parse(manifest);
  return `${JSON.stringify(runtime, null, 2)}\n`;
}

async function assertDevServerPins(
  pluginManifest: string,
  pins: Readonly<Record<string, string>>,
): Promise<void> {
  const plugin = pathToFileURL(await realpath(pluginManifest));
  for (const [name, expected] of Object.entries(pins))
    await assertInstalledVersion(name, plugin, expected);
}

export async function assertPublishedStarterInstall(
  appDir: string,
  version: string,
  release: ReleaseLineStarterContract,
  mode: 'development' | 'production' | 'runtime-only',
): Promise<void> {
  const from = pathToFileURL(join(appDir, 'package.json'));
  for (const name of FRAMEWORK_PACKAGES) await assertInstalledVersion(name, from, version);
  const server = release.devServer;
  if (mode === 'development') {
    await assertInstalledVersion('vite', from, release.pin);
    const pluginManifest = findPackageJSON(DEV_SERVER_PACKAGE, from);
    if (!pluginManifest) throw new Error(`Cannot resolve ${DEV_SERVER_PACKAGE} from ${appDir}`);
    await assertDevServerPins(pluginManifest, server.pins);
    return;
  }

  // npm keeps omitted entries in its lockfile. Check that no matching entry
  // actually exists on disk, including nested installations.
  const lock = JSON.parse(await readFile(join(appDir, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, unknown>;
  };
  const devServerNames = [DEV_SERVER_PACKAGE, 'hono', ...Object.keys(server.pins)];
  for (const path of Object.keys(lock.packages)) {
    const name = path.split('node_modules/').at(-1);
    const installed = join(appDir, path, 'package.json');
    if (!name || !devServerNames.includes(name) || !existsSync(installed)) continue;
    if (mode === 'runtime-only') {
      throw new Error(
        `Runtime-only starter installed the dev-server dependency ${name} at ${path}`,
      );
    }
    // npm can retain a declared devDependency when Router also names it as
    // an optional peer. Its installed tree must still honor the release pins.
    if (name === DEV_SERVER_PACKAGE) await assertDevServerPins(installed, server.pins);
  }
}
