/** Each case builds a separate consumer app with the real Router CLI. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');

export async function write(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

/** Match the consumer layout without hoisted compiler or protocol dependencies. */
async function linkWorkspacePackages(appDir: string): Promise<void> {
  const nodeModules = join(appDir, 'node_modules');
  const scoped = join(nodeModules, '@openelement');
  await mkdir(scoped, { recursive: true });
  for (const pkg of ['router', 'element']) {
    await symlink(join(REPO_ROOT, 'packages', pkg), join(scoped, pkg), 'dir');
  }
  await symlink(join(REPO_ROOT, 'node_modules', 'vite'), join(nodeModules, 'vite'), 'dir');
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'hono'),
    join(nodeModules, 'hono'),
    'dir',
  );
}

export function createBuildFixture(name: string): {
  createApp(prefix: string): Promise<string>;
  cleanup(): Promise<void>;
} {
  const fixtureRoots: string[] = [];

  async function createApp(prefix: string): Promise<string> {
    const created = await mkdtemp(join(tmpdir(), prefix));
    fixtureRoots.push(created);
    const root = await realpath(created);
    const appDir = join(root, 'app');
    await write(
      join(appDir, 'package.json'),
      JSON.stringify({ name, private: true, type: 'module' }),
    );
    await write(
      join(appDir, 'vite.config.ts'),
      [
        "import { openElement } from '@openelement/router/vite';",
        "import { defineConfig } from 'vite';",
        '',
        'export default defineConfig({ plugins: [openElement()] });',
        '',
      ].join('\n'),
    );
    await linkWorkspacePackages(appDir);
    return appDir;
  }

  async function cleanup(): Promise<void> {
    for (const root of fixtureRoots)
      await rm(root, { recursive: true, force: true }).catch(() => {});
  }

  return { createApp, cleanup };
}

export async function runBuild(
  appDir: string,
  ...args: string[]
): Promise<{ code: number; output: string }> {
  const build = spawn(process.execPath, [ROUTER_BUILD_CLI, ...args], { cwd: appDir });
  let output = '';
  build.stdout.on('data', (chunk) => (output += chunk));
  build.stderr.on('data', (chunk) => (output += chunk));
  const [code] = await once(build, 'close');
  return { code: code ?? -1, output };
}
