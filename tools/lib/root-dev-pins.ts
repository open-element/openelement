/**
 * Single-source-of-truth workspace devDependency pins read from the root
 * `package.json` (and `pnpm-lock.yaml` for `@voidzero-dev/vite-plus-core`), so
 * pack staging and packed-consumer qualification harnesses never drift behind
 * hardcoded version strings.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname!, '../..');
const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export interface RootDevPins {
  readonly typescript: string;
  readonly vite: string;
  readonly vitePlus: string;
  readonly vitePlusCore: string;
}

function requireExactDevPin(devDependencies: Record<string, unknown>, name: string): string {
  const raw = devDependencies[name];
  if (typeof raw !== 'string' || !EXACT_SEMVER_RE.test(raw)) {
    throw new Error(
      `[root-dev-pins] root package.json devDependencies['${name}'] must be an exact version, got ${JSON.stringify(raw)}`,
    );
  }
  return raw;
}

function readVitePlusCorePin(lockPath: string, fallback: string): string {
  if (!existsSync(lockPath)) return fallback;
  const lockText = readFileSync(lockPath, 'utf8');
  const match = /'@voidzero-dev\/vite-plus-core@([^':(\s]+)':/.exec(lockText);
  if (!match || !EXACT_SEMVER_RE.test(match[1]!)) return fallback;
  return match[1]!;
}

export function loadRootDevPins(repoRoot: string = REPO_ROOT): RootDevPins {
  const pkgPath = resolve(repoRoot, 'package.json');
  const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    devDependencies?: Record<string, unknown>;
  };
  const devDeps = parsed.devDependencies ?? {};
  const vitePlus = requireExactDevPin(devDeps, 'vite-plus');
  return {
    typescript: requireExactDevPin(devDeps, 'typescript'),
    vite: requireExactDevPin(devDeps, 'vite'),
    vitePlus,
    vitePlusCore: readVitePlusCorePin(resolve(repoRoot, 'pnpm-lock.yaml'), vitePlus),
  };
}

export const ROOT_DEV_PINS: RootDevPins = loadRootDevPins();
