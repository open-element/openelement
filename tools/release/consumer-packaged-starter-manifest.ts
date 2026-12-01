/**
 * consumer-packaged-starter-manifest.ts — the scaffolded-starter manifest
 * qualification of the packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * Asserts the packed create CLI's output is the canonical package-manager-
 * neutral starter (dependency surface, script wiring, version pins), rewires
 * the @openelement/* pins to the same current-SHA tarballs, writes the
 * harness-side pnpm overrides carrier, installs the starter's dependency
 * surface and proves neither node_modules tree borrows from the repository.
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  consumerPnpmOverridesYaml,
  runConsumer,
} from './consumer-packaged-shared.ts';
import {
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
  TAILWIND_STARTER_PIN,
} from '../../packages/create/src/version.ts';
import { NPM_INSTALL_TIMEOUT_MS } from './consumer-packaged-starter-constants.ts';
import { type PackedStarterSetup } from './consumer-packaged-starter-setup.ts';

async function readJson<T = unknown>(path: string | URL): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

/** The installed scratch starter the build and leg phases consume. */
export interface PackedStarterManifestResult {
  starter: string;
  generatedDependencies: Record<string, string>;
}

/** See the file header; qualifies and installs the scaffolded starter. */
export async function qualifyPackedStarterManifest(
  setup: PackedStarterSetup,
  PW_PROBE_PIN: string,
): Promise<PackedStarterManifestResult> {
  const { tmp, tarballFor, routerTarball, elementTarball } = setup;
  const starter = join(tmp, 'starter');
  const manifestPath = join(starter, 'package.json');
  const manifest = (await readJson(manifestPath)) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    scripts: Record<string, string>;
  };
  // The generated starter must expose exactly the supported product
  // dependency surface — no more, no less (a missing pin breaks the consumer;
  // an extra one would leak an internal alias into the public contract).
  // Subpaths (jsx-runtime, /vite, /nitro-mount) resolve through the packages'
  // own exports maps and are never separate pins. The #1530 showcase scaffold
  // keeps all styling in platform CSS files, so the runtime surface is the two
  // framework packages; the dev-server pair
  // (`@hono/vite-dev-server` + its `hono` peer) rides devDependencies — it is
  // loaded lazily by the dev server only, so a production install
  // (`npm install --omit=dev`) never pulls it (owner ruling 2026-10-09).
  const productDependencies = ['@openelement/element', '@openelement/router'];
  if (Object.keys(manifest.dependencies).sort().join('\n') !== productDependencies.join('\n')) {
    throw new Error(
      'Packed starter exposes an unsupported dependency surface:\n' +
        Object.keys(manifest.dependencies).sort().join('\n'),
    );
  }
  for (const [name, expected] of Object.entries({
    '@hono/vite-dev-server': DEV_SERVER_STARTER_PIN,
    hono: HONO_STARTER_PIN,
  })) {
    if (manifest.devDependencies[name] !== expected) {
      throw new Error(
        `Packed starter is missing the dev-server peer as a devDependency: ` +
          `${name}=${manifest.devDependencies[name] ?? '<missing>'}, expected ${expected}`,
      );
    }
  }
  // The CLI runs non-interactively here, so the scaffold must be the ONE
  // default form: Tailwind-ON (owner ruling 2026-10-08 — one default, no
  // variant, no flag) carrying the #1530 showcase pages. The toolchain is
  // package-manager neutral (alpha15): the manifest PINS `vite` directly at
  // the version the router itself resolves, and carries no pnpm-only
  // `vite-plus`/`catalog:` entry — the shipped scaffold has no workspace
  // file to resolve one through.
  if (manifest.devDependencies.vite !== VITE_DEV_PIN) {
    throw new Error(
      `Packed starter is not the package-manager-neutral form: devDependency vite=` +
        `${manifest.devDependencies.vite ?? '<missing>'}, expected the router's own ` +
        `pin ${VITE_DEV_PIN}`,
    );
  }
  if (manifest.devDependencies['vite-plus'] !== undefined) {
    throw new Error(
      `Packed starter still declares the retired Vite+ dependency: vite-plus=` +
        `${manifest.devDependencies['vite-plus']}`,
    );
  }
  for (const [name, expected] of Object.entries({
    '@tailwindcss/vite': TAILWIND_STARTER_PIN,
    tailwindcss: TAILWIND_STARTER_PIN,
  })) {
    if (manifest.devDependencies[name] !== expected) {
      throw new Error(
        `Packed starter is not the Tailwind-ON default form: devDependency ` +
          `${name}=${manifest.devDependencies[name] ?? '<missing>'}, expected ${expected}`,
      );
    }
  }
  for (const sheet of ['theme.css']) {
    if (!existsSync(join(starter, 'app', 'styles', sheet))) {
      throw new Error(`Packed starter is missing app/styles/${sheet}`);
    }
  }
  const generatedDependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  } as Record<string, string>;
  // Owner ruling 2026-10-09: the scaffold rides the 1.0 line with caret
  // ranges, so the generated range must name the current release as its
  // LOWER BOUND (`^<version>`) — a bare exact pin or an older floor would
  // freeze adopters out of the line. This assertion runs before the rewire
  // below turns the specifiers into file: URLs.
  const expectedPins: Record<string, string> = {
    '@openelement/router': `^${PACKAGE_VERSION}`,
    '@openelement/element': `^${PACKAGE_VERSION}`,
  };
  for (const [name, expected] of Object.entries(expectedPins)) {
    if (manifest.dependencies[name] !== expected) {
      throw new Error(
        `Packed starter dependency ${name}=${manifest.dependencies[name]}, expected=${expected}`,
      );
    }
  }
  // The lifecycle is the starter's own scripts; the legs below run them
  // exactly as an adopter would (the scaffold is package-manager neutral,
  // so the scripts are plain `oe …` commands any manager can run).
  // `preview` is deliberately absent (owner ruling 2026-10-09): the default
  // starter ships /api/ping, so a preview script could only ever refuse, and
  // the documented spelling is the router bin's `start --mode=preview`
  // (exercised below). `typecheck` is `tsc --noEmit`; the `fmt`/`lint`
  // toolchain entries exist too but this gate does not drive them.
  for (const script of ['dev', 'typecheck', 'test', 'build', 'start']) {
    if (typeof manifest.scripts[script] !== 'string') {
      throw new Error(`Packed starter is missing the '${script}' script.`);
    }
  }
  if (manifest.scripts.preview !== undefined) {
    throw new Error(
      "Packed starter still ships a 'preview' script; the lifecycle is " +
        'dev/typecheck/test/build/start and preview mode lives on the router bin.',
    );
  }
  // The dev entry: the router bin's `oe dev` subcommand — manager-neutral,
  // the one documented spelling — the dev leg below rides it with the
  // flags `oe dev` parses (--port/--host/--strictPort).
  if (manifest.scripts.dev !== 'oe dev') {
    throw new Error(
      `Packed starter script 'dev' is not the package-manager-neutral form (oe dev): ` +
        `${manifest.scripts.dev}`,
    );
  }
  // The bin seam, read off the realized artifact: `build`/`start` must call
  // the router bin npm materializes from the packed router manifest — `oe`
  // (the short alias the scaffold spells) or `openelement` (the long name;
  // both bins are the same dispatcher) — never a path into the installed
  // tree.
  for (const script of ['build', 'start']) {
    if (!/\b(?:oe|openelement)\b/.test(manifest.scripts[script])) {
      throw new Error(
        `Packed starter script '${script}' does not run the router bin: ` +
          `${manifest.scripts[script]}`,
      );
    }
  }
  for (const script of ['build', 'start', 'preview']) {
    if (manifest.scripts[script]?.includes('node_modules')) {
      throw new Error(
        `Packed starter script '${script}' names an installed-tree path: ` +
          `${manifest.scripts[script]}`,
      );
    }
  }

  // Install the starter's own dependency surface: the @openelement/* pins are
  // rewired to the SAME current-SHA tarballs installed above, so the legs
  // qualify the packed artifacts end-to-end; everything else resolves from
  // the registry. pnpm is the scaffolded package manager (packageManager pin).
  manifest.dependencies['@openelement/router'] = pathToFileURL(routerTarball).href;
  manifest.dependencies['@openelement/element'] = pathToFileURL(elementTarball).href;
  // The browser-matrix probe (PW_STARTER_PROBE_SCRIPT) resolves
  // @playwright/test from inside the starter, so this gate supplies the pin as
  // a devDependency of the QUALIFICATION — the shipped template carries no
  // browser dependency (owner ruling 2026-10-09), and the declared dependency
  // surface above is asserted before this point.
  manifest.devDependencies['@playwright/test'] = PW_PROBE_PIN;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  // OWNER DECISION (alpha15 option B): the shipped scaffold is
  // package-manager neutral and carries NO pnpm-workspace.yaml, so the
  // packed tarball pinning lives HERE — in the harness's own scratch tree —
  // and never in the shipped payload. First prove the scaffold stayed
  // neutral: the read is itself the existence check, and only ENOENT is the
  // expected outcome (any other IO error fails the step). The shipped
  // scaffold is the packed CLI's own output in this fresh temp directory,
  // so no second writer can race a check-then-write window.
  const workspacePath = join(starter, 'pnpm-workspace.yaml');
  let shippedWorkspace: string | null = null;
  try {
    shippedWorkspace = await readFile(workspacePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
  if (shippedWorkspace !== null) {
    throw new Error(
      `Packed starter ships a pnpm-specific workspace file (${workspacePath}); the ` +
        `package-manager-neutral scaffold must not:\n${shippedWorkspace.slice(0, 200)}`,
    );
  }
  // Since #1557 the packed element/router tarballs carry transitive workspace
  // pins (protocol, compiler at the exact current version) the registry does
  // not have before release day — pnpm 12 reads overrides from the workspace
  // file, so the qualification pins every framework package to this
  // checkout's tarballs. This carrier is the HARNESS's own file: it never
  // ships, and the scaffold's bytes are untouched.
  const frameworkTarballs: Array<[string, string]> = [
    ['@openelement/protocol', tarballFor('@openelement/protocol')],
    ['@openelement/element', elementTarball],
    ['@openelement/compiler', tarballFor('@openelement/compiler')],
    ['@openelement/router', routerTarball],
  ];
  await writeFile(
    workspacePath,
    `# Written by tools/release/consumer-packaged-starter.ts — harness-side pinning.\n` +
      `# NOT part of the scaffold: the packed starter ships no workspace file.\n` +
      consumerPnpmOverridesYaml(frameworkTarballs.map(([name, path]) => ({ name, path }))),
  );
  const installStarter = await runConsumer('pnpm', ['install', '--no-frozen-lockfile'], starter, {
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  if (!installStarter.success) {
    throw new Error(`Starter dependency install failed:\n${installStarter.output}`);
  }

  // A packed consumer is a closed world. Neither node_modules tree — the
  // tarball install above nor the starter's own pnpm install — may borrow
  // missing modules from this repository.
  await assertConsumerDoesNotResolveIntoRepository(join(tmp, 'node_modules'), 'Packed consumer');
  await assertConsumerDoesNotResolveIntoRepository(
    join(starter, 'node_modules'),
    'Packed consumer',
  );

  return { starter, generatedDependencies };
}
