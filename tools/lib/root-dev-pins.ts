/**
 * Single-source-of-truth workspace devDependency pins read from the root
 * `package.json`, so packed-consumer qualification harnesses never drift behind
 * hardcoded version strings.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname!, '../..');
const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export interface RootDevPins {
  readonly typescript: string;
  readonly vite: string;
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

function readDevDependencies(repoRoot: string): Record<string, unknown> {
  const pkgPath = resolve(repoRoot, 'package.json');
  const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    devDependencies?: Record<string, unknown>;
  };
  return parsed.devDependencies ?? {};
}

export function loadRootDevPin(name: string, repoRoot = REPO_ROOT): string {
  return requireExactDevPin(readDevDependencies(repoRoot), name);
}

export function loadRootDevPins(repoRoot: string = REPO_ROOT): RootDevPins {
  const devDeps = readDevDependencies(repoRoot);
  return {
    typescript: requireExactDevPin(devDeps, 'typescript'),
    vite: requireExactDevPin(devDeps, 'vite'),
  };
}

export const ROOT_DEV_PINS: RootDevPins = loadRootDevPins();
