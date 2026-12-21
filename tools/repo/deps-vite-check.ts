/** Check the actual Vite declarations, starter and resolved pnpm packages. */
import { glob, readFile } from 'node:fs/promises';
import process from 'node:process';
import { minVersion, satisfies } from 'semver';
import { parseAllDocuments } from 'yaml';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';

export const VITE_DEV_PIN = ROOT_DEV_PINS.vite;
const VITE_PEER_RANGE = '>=8.1.7';
const ROUTER = 'packages/router/package.json';
const COMPILER = 'packages/compiler/package.json';
const TEMPLATE = 'packages/create/templates/package.json.tmpl';

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

interface ViteViolation {
  where: string;
  message: string;
}

export function checkManifest(path: string, manifest: Manifest): ViteViolation[] {
  const failures: ViteViolation[] = [];
  const fail = (slot: string, message: string) =>
    failures.push({ where: path + ' ' + slot, message });
  for (const slot of ['dependencies', 'devDependencies', 'peerDependencies'] as const) {
    for (const [key, value] of Object.entries(manifest[slot] ?? {})) {
      const location = slot + '.' + key;
      if (
        /rolldown-vite|@openelement\/adapter-vite|@rollup\/plugin-terser/.test(key + ' ' + value)
      ) {
        fail(location, 'retired bundler dependency');
      }
      if (key !== 'vite') continue;
      const minimum =
        typeof value === 'string' && satisfies(VITE_DEV_PIN, value) && minVersion(value);
      if (!minimum || minimum.major !== 8 || !satisfies(minimum, VITE_PEER_RANGE)) {
        fail(
          location,
          `expected Vite ${VITE_PEER_RANGE} with support for the project pin ${VITE_DEV_PIN}, found ${value}`,
        );
      }
    }
  }
  if (path === ROUTER || path === COMPILER) {
    if (
      manifest.peerDependencies?.vite !== VITE_PEER_RANGE ||
      manifest.peerDependenciesMeta?.vite?.optional !== true
    ) {
      fail('peerDependencies.vite', `expected optional Vite peer ${VITE_PEER_RANGE}`);
    }
  }
  const pin = path === ROUTER ? 'dependencies' : path === TEMPLATE ? 'devDependencies' : undefined;
  if (pin && manifest[pin]?.vite !== VITE_DEV_PIN) {
    fail(pin + '.vite', `pin Vite exactly at ${VITE_DEV_PIN}`);
  }
  return failures;
}

export function checkLockfileVite(text: string): ViteViolation[] {
  // pnpm can keep the package manager in a separate YAML document.
  const keys = parseAllDocuments(text).flatMap((doc) => {
    if (doc.errors.length) throw doc.errors[0];
    return Object.keys(doc.toJS()?.packages ?? {}).filter((key) => key.startsWith('vite@'));
  });
  if (keys.length === 1 && keys[0] === 'vite@' + VITE_DEV_PIN) return [];
  return [
    {
      where: 'pnpm-lock.yaml',
      message: `expected only vite@${VITE_DEV_PIN}, found ${keys.join(', ') || 'none'}`,
    },
  ];
}

const BUNDLER_IMPORT_RE = /from\s+['"](?:npm:)?(?:esbuild|rollup|rolldown-vite)(?=['"/@])/;

export function checkBundlerImports(files: { path: string; text: string }[]): ViteViolation[] {
  return files
    .filter(({ text }) => BUNDLER_IMPORT_RE.test(text))
    .map(({ path }) => ({
      where: path,
      message:
        'second first-party bundler orchestration is retired; build through the single Router Vite plugin',
    }));
}

if (import.meta.main) {
  const failures = checkLockfileVite(await readFile('pnpm-lock.yaml', 'utf8'));
  const manifests = new Set([
    'package.json',
    ROUTER,
    COMPILER,
    TEMPLATE,
    'www/package.json',
    'oros/package.json',
    'oros-site/package.json',
    'tests/e2e/starter-smoke/package.json',
  ]);
  for await (const path of glob([
    'packages/*/package.json',
    'tools/*/package.json',
    'examples/*/package.json',
    'examples/*/app/package.json',
    'tests/fixtures/*/package.json',
  ])) {
    manifests.add(path.replaceAll('\\', '/'));
  }
  for (const path of manifests) {
    failures.push(...checkManifest(path, JSON.parse(await readFile(path, 'utf8'))));
  }
  for await (const path of glob(['packages/*/src/**/*.{ts,tsx}', 'tools/lib/**/*.{ts,tsx}'])) {
    failures.push(...checkBundlerImports([{ path, text: await readFile(path, 'utf8') }]));
  }
  for (const failure of failures) console.error(`FAIL ${failure.where}: ${failure.message}`);
  if (failures.length) process.exitCode = 1;
  else
    console.log(
      `vite-unification ok (router + starter template pinned ${VITE_DEV_PIN}, peer ${VITE_PEER_RANGE})`,
    );
}
