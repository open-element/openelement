import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';

export const STARTER_DEV_SERVER_PNPM_OVERRIDES = Object.fromEntries(
  Object.entries(DEV_SERVER_DEPENDENCY_OVERRIDES).map(([name, version]) => [
    `@hono/vite-dev-server>${name}`,
    version,
  ]),
);

export function formatPnpmOverrides(overrides: Readonly<Record<string, string>>): string {
  return stringify({ overrides });
}

/** Older published starters may omit the file. Current candidates require every requested pin. */
export async function readStarterPnpmOverrides(
  appDir: string,
  context: string,
  requiredPins: Readonly<Record<string, string>> = {},
): Promise<Record<string, string>> {
  const path = join(appDir, 'pnpm-workspace.yaml');
  let yaml: string | undefined;
  try {
    yaml = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
  let overrides: Record<string, string> = {};
  if (yaml !== undefined) {
    const config: unknown = parse(yaml);
    if (
      !config ||
      typeof config !== 'object' ||
      !('overrides' in config) ||
      Object.keys(config).length !== 1
    ) {
      throw new Error(`${context} ships a pnpm-workspace.yaml with settings beyond overrides`);
    }
    const declared = config.overrides;
    if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
      throw new Error(`${context} ships a pnpm-workspace.yaml without an overrides mapping`);
    }
    overrides = Object.fromEntries(
      Object.entries(declared).map(([name, spec]) => {
        if (typeof spec !== 'string') {
          throw new Error(`${context} must use a string override for ${name}`);
        }
        return [name, spec];
      }),
    );
  }
  for (const [name, spec] of Object.entries(requiredPins)) {
    if (overrides[name] !== spec) {
      throw new Error(`${context} requires pnpm override ${name}: ${spec}`);
    }
  }
  return overrides;
}
