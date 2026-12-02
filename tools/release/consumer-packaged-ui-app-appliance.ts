/**
 * consumer-packaged-ui-app-appliance.ts — the scratch-tree assembly half of
 * the packed-artifact UI-appliance consumer walkthrough
 * (tools/release/consumer-packaged-ui-app.ts).
 *
 * It stages the utility-widget package tarball, scaffolds the canonical starter
 * through the packed create CLI, installs the six packed tarballs into the
 * scratch consumer, and edits the generated appliance into a package-island
 * consumer with NO Tailwind configuration (ADR-0167). It stops once the
 * installed @openelement/ui sheet bytes are read: the lifecycle legs
 * (dev/typecheck/build/start) and the build assertions live in the entry.
 */

import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertPackedTarballsFresh,
  consumerPnpmOverridesYaml,
  runConsumer,
} from './consumer-packaged-shared.ts';
import { PACKAGE_VERSION, RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { readPackages } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { writePackedGeneratedElements } from '../lib/packed-generated-elements.ts';
import { CREATE_BIN } from './npm-manifest.ts';
import { PW_PROBE_PIN } from './consumer-packaged-starter.ts';
import ts from 'typescript';
import { CREATE_VERSION } from '../../packages/create/src/version.ts';
import {
  formatGeneratedElementRefusals,
  readGeneratedElementFacts,
} from '../../packages/ui/tools/generated-element-facts.ts';
import type { OpenElementPackageManifest } from '../../packages/protocol/src/manifest.ts';
import {
  CONFIG_ANCHOR,
  PROBE_ROLE,
  PROBE_ROLE_VALUE,
  PROBE_THEME_SOURCE,
  STARTER_ISLAND_UTILITY,
  UI_LAB_COMPONENT,
  UI_LAB_ROUTE,
  UTILITY_WIDGET_COMPONENT,
  UTILITY_WIDGET_TAG,
} from './consumer-packaged-ui-app-sources.ts';

const repoRoot = resolve(import.meta.dirname!, '../..');

// A harness budget, never an assertion: a hermetic cold-cache install must be
// able to download the full external tree (vite, typescript, hono). Measured
// 2026-11-23 at ~75KB/s registry throughput, that tree needs >5 minutes, so the
// budget is sized for constrained networks instead of misreading slowness as
// breakage.
const NPM_INSTALL_TIMEOUT_MS = 20 * 60_000;

export async function readJson<T = unknown>(path: string | URL): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

/**
 * Stage the probe through the production generated-element packer, then
 * install the resulting npm tarball in the appliance.
 */
async function packUtilityWidget(dir: string): Promise<string> {
  const name = '@acme/utility-widget';
  const file = 'utility-widget.tsx';
  const read = readGeneratedElementFacts({
    file,
    source: UTILITY_WIDGET_COMPONENT,
    tag: UTILITY_WIDGET_TAG,
  });
  if (read.kind !== 'admitted') {
    const detail = read.kind === 'refused' ? formatGeneratedElementRefusals(read.diagnostics) : '';
    throw new Error(`the utility-widget probe did not compile (${read.kind})\n${detail}`);
  }
  const { className, exportName, root, ssrHostExport } = read.facts;
  if (ssrHostExport === undefined) {
    throw new Error('the utility-widget probe emitted no SSR host producer');
  }
  const manifest = {
    schemaVersion: '1.0.0',
    packageName: name,
    version: '1.0.0',
    description: 'Packed shadow component styled only by dependency Tailwind utilities.',
    declarations: [
      {
        tagName: UTILITY_WIDGET_TAG,
        className,
        openElement: {
          ssr: true,
          dsd: true,
          hydrate: 'load',
          status: 'experimental',
          module: `${name}/utility-widget`,
          export: exportName,
          root,
          ssrHostExport,
          tailwind: { required: true, sources: [PROBE_THEME_SOURCE] },
        },
      },
    ],
  } satisfies OpenElementPackageManifest;
  const sourceDir = join(dir, 'utility-widget-source');
  const pkgDir = join(dir, 'acme-utility-widget');
  await mkdir(join(sourceDir, 'src'), { recursive: true });
  await mkdir(join(pkgDir, 'src'), { recursive: true });
  await writeFile(join(sourceDir, 'src', file), UTILITY_WIDGET_COMPONENT);
  const manifestJson = JSON.stringify(manifest, null, 2);
  await writeFile(join(sourceDir, 'src', 'generated-manifest.json'), `${manifestJson}\n`);
  await writeFile(
    join(pkgDir, 'package.json'),
    `${JSON.stringify(
      {
        name,
        version: manifest.version,
        type: 'module',
        exports: {
          '.': './src/utility-widget.js',
          './manifest': './src/manifest.js',
          './utility-widget': './src/utility-widget.js',
        },
        dependencies: {
          '@openelement/element': PACKAGE_VERSION,
          '@openelement/router': PACKAGE_VERSION,
        },
        files: ['src'],
      },
      null,
      2,
    )}\n`,
  );
  // The release packer adds compiled bindings and their candidate footer to a
  // staged authored module, the same boundary it receives from vp pack.
  const authoredJs = ts.transpileModule(UTILITY_WIDGET_COMPONENT, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: '@openelement/element',
    },
  }).outputText;
  await writeFile(join(pkgDir, 'src', 'utility-widget.js'), authoredJs);
  await writePackedGeneratedElements(
    { dir: sourceDir, name, exports: { './utility-widget': `./src/${file}` } },
    pkgDir,
  );
  await writeFile(join(pkgDir, 'src', 'manifest.js'), `export const manifest = ${manifestJson};\n`);
  // The package-owned theme source, shipped in the tarball (`files: ['src']`).
  await writeFile(
    join(pkgDir, 'src', 'theme.css'),
    `@theme {\n  ${PROBE_ROLE}: ${PROBE_ROLE_VALUE};\n}\n`,
  );
  const packed = await runConsumer('npm', ['pack', '--pack-destination', dir], pkgDir, {
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  if (!packed.success) {
    throw new Error(`Packing @acme/utility-widget failed:\n${packed.output}`);
  }
  const tarball = join(dir, 'acme-utility-widget-1.0.0.tgz');
  if (!existsSync(tarball)) {
    throw new Error(`npm pack produced no tarball at ${tarball}:\n${packed.output}`);
  }
  return tarball;
}

// ─── The appliance sources ──────────────────────────────────────────────────
//
// The prerendered page renders all three exercised UI components by tag; the
// compiled page module (components/ui-lab.tsx) references them, which is the
// reachability evidence the client build's island admission consumes. The
// sheet markers below are the authored bytes of the installed package's own
// files (not copies): the assertions read them back from the installed tree.

/** The assembled scratch appliance: the starter tree and the installed sheet. */
export interface UiAppliance {
  starter: string;
  uiSheet: string;
  uiSheetPath: string;
}

/**
 * Assemble the scratch consumer inside `tmp` and return the paths the
 * lifecycle legs read. The caller owns `tmp` (it must create it first and
 * remove it in a finally block, so a failed assembly cannot leak the tree).
 */
export async function assembleUiAppliance(tmp: string): Promise<UiAppliance> {
  const npmEnv = {
    NPM_CONFIG_CACHE: join(tmpdir(), 'openelement-packed-consumer-npm-cache-v1'),
  };
  const workspacePackages = await readPackages();
  const tarballFor = (name: string): string => {
    const pkg = workspacePackages.find((candidate) => candidate.name === name);
    if (!pkg) throw new Error(`Retained package missing from workspace graph: ${name}`);
    return join(repoRoot, tarballPath(pkg));
  };
  const tarballs = RETAINED_PACKAGE_NAMES.map(tarballFor);
  for (const tarball of tarballs) {
    if (!existsSync(tarball)) {
      throw new Error(
        `Missing packed release artifact: ${tarball} (run \`pnpm --dir tools/release run pack:dry-run\` first)`,
      );
    }
  }
  await assertPackedTarballsFresh(tarballs);
  const uiTarball = tarballFor('@openelement/ui');
  const routerTarball = tarballFor('@openelement/router');
  const elementTarball = tarballFor('@openelement/element');

  // The npm half of the hermetic seal, mirroring the pnpm carrier this leg
  // writes into the appliance below (consumerPnpmOverridesYaml). npm resolves
  // a tarball's inter-package edges (e.g. @openelement/ui ->
  // @openelement/element@1.0.0-alpha.16) as registry specs: argv tarballs
  // join the root only after the nested ranges resolve, so the unpublished
  // exact version queries registry.npmjs.org and the install dies at
  // ETARGET/notarget. Sealing every retained name to its own packed tarball
  // in a scratch manifest's dependencies AND overrides keeps every
  // resolution path on these tarballs — before the publish, where the
  // registry has no such version, and after it, where a published copy would
  // otherwise mix into the packed proof. The specs live in the manifest
  // rather than argv because npm rejects an override for a directly-installed
  // argv name (EOVERRIDE).
  const pinnedTarballs = Object.fromEntries(
    RETAINED_PACKAGE_NAMES.map((name) => [name, `file:${tarballFor(name)}`]),
  );
  await writeFile(
    join(tmp, 'package.json'),
    `${JSON.stringify(
      {
        name: 'openelement-packed-ui-app-consumer',
        private: true,
        dependencies: pinnedTarballs,
        overrides: pinnedTarballs,
      },
      null,
      2,
    )}\n`,
  );
  const install = await runConsumer(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-timeout=300000'],
    tmp,
    { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
  );
  if (!install.success) throw new Error(`Packed package installation failed:\n${install.output}`);

  const createBinName = Object.keys(CREATE_BIN).sort()[0];
  const create = await runConsumer(
    'npm',
    ['exec', createBinName, '--', 'starter', '--no-install'],
    tmp,
    { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
  );
  if (!create.success) throw new Error(`Packed starter generation failed:\n${create.output}`);
  if (!create.output.includes(`@openelement/create ${CREATE_VERSION}`)) {
    throw new Error(
      `Packed create CLI handoff box does not name its version ` +
        `(@openelement/create ${CREATE_VERSION}):\n${create.output}`,
    );
  }

  // Exercise literal spaces and tildes in the archive path on every runner.
  const widgetPacks = 'widget packs~1';
  const widgetPackDir = join(tmp, widgetPacks);
  await mkdir(widgetPackDir);
  const widgetTarball = await packUtilityWidget(widgetPackDir);

  // --- Appliance 1: the ui dependency + the framework declaration ---
  const starter = join(tmp, 'starter');
  const manifestPath = join(starter, 'package.json');
  const manifest = (await readJson(manifestPath)) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    scripts: Record<string, string>;
  };
  // The appliance drives the starter's own lifecycle scripts (`typecheck` is
  // `tsc --noEmit`); `fmt`/`lint` exist too but this appliance does not
  // drive them.
  for (const script of ['dev', 'typecheck', 'build', 'start']) {
    if (typeof manifest.scripts[script] !== 'string') {
      throw new Error(`Packed starter is missing the '${script}' script.`);
    }
  }
  manifest.dependencies['@openelement/router'] = pathToFileURL(routerTarball).href;
  manifest.dependencies['@openelement/element'] = pathToFileURL(elementTarball).href;
  // The appliance's own dependency: the package the README's recipe teaches.
  manifest.dependencies['@openelement/ui'] = pathToFileURL(uiTarball).href;
  // The browser probe (gap B) resolves @playwright/test from inside the
  // starter, exactly as the starter leg supplies its own probe pin.
  manifest.devDependencies['@playwright/test'] = PW_PROBE_PIN;
  // A relative file: spec gives pnpm a literal path to the scratch archive.
  manifest.dependencies['@acme/utility-widget'] =
    `file:../${widgetPacks}/${basename(widgetTarball)}`;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  // OWNER DECISION (alpha15 option B): the shipped scaffold is
  // package-manager neutral and carries NO pnpm-workspace.yaml, so the
  // packed tarball pinning lives HERE — in the harness's own scratch tree —
  // and never in the shipped payload. First prove the scaffold stayed
  // neutral: the read is itself the existence check, and only ENOENT is the
  // expected outcome (any other IO error fails the step). The scaffold is
  // the packed CLI's own output in this fresh temp directory, so no second
  // writer can race a check-then-write window.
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
  // Every framework package resolves to this checkout's tarballs (the #1557
  // transitive workspace pins), so the legs qualify the packed artifacts
  // end-to-end. This carrier is the HARNESS's own file: it never ships, and
  // the scaffold's bytes are untouched.
  const frameworkTarballs: Array<[string, string]> = [
    ['@openelement/protocol', tarballFor('@openelement/protocol')],
    ['@openelement/element', elementTarball],
    ['@openelement/compiler', tarballFor('@openelement/compiler')],
    ['@openelement/router', routerTarball],
    ['@openelement/ui', uiTarball],
  ];
  await writeFile(
    workspacePath,
    `# Written by tools/release/consumer-packaged-ui-app.ts — harness-side pinning.\n` +
      `# NOT part of the scaffold: the packed starter ships no workspace file.\n` +
      consumerPnpmOverridesYaml(frameworkTarballs.map(([name, path]) => ({ name, path }))),
  );

  const configPath = join(starter, 'openelement.config.ts');
  const config = await readFile(configPath, 'utf8');
  if (!config.includes(CONFIG_ANCHOR)) {
    throw new Error(
      `Packed starter openelement.config.ts lost its "${CONFIG_ANCHOR}" anchor — ` +
        'the appliance cannot declare packageIslands (file):\n' +
        config.slice(0, 500),
    );
  }
  await writeFile(
    configPath,
    config.replace(
      CONFIG_ANCHOR,
      `${CONFIG_ANCHOR}\n  packageIslands: ['@openelement/ui', '@acme/utility-widget'],`,
    ),
  );

  // ─── The appliance declares NO Tailwind configuration ────────────────────
  // The acceptance this gate carries (ADR-0167): every component here is
  // styled because the ADMITTED PACKAGES declare the requirement and own the
  // theme sources — the application names none of them. The starter's own
  // `tailwind` key is therefore removed, and the build must still emit the
  // document sheet, the component sheet, the DSD links and the role the probe
  // package declares.
  const withIslands = await readFile(configPath, 'utf8');
  const stripped = withIslands.replace(/\n\s*tailwind:\s*\{[\s\S]*?\},/, '');
  if (stripped === withIslands) {
    throw new Error(
      'the packed starter openelement.config.ts carries no `tailwind: { … }` block to remove — ' +
        'the no-configuration appliance cannot state its edit:\n' +
        withIslands.slice(0, 600),
    );
  }
  if (/^\s*tailwind\s*:/m.test(stripped)) {
    throw new Error(
      'the appliance still declares `tailwind` after the edit — the acceptance requires an ' +
        'application with no Tailwind configuration:\n' +
        stripped.slice(0, 600),
    );
  }
  await writeFile(configPath, stripped);

  // ─── Gap A: the starter's OWN island uses a Tailwind utility (S.2 gate) ──
  // The starter is generated by the real packed create CLI above; this edit
  // touches the GENERATED app (the shipped template default is unchanged, so
  // no authoring-design decision is taken here). The island's shadow markup
  // gains the probe utility, and the component stylesheet must carry the
  // rule.
  //
  // The anchor is the island's FIRST class attribute rather than a specific
  // class name: the template authors its presentation as utilities now, so
  // naming one of them here would re-state a design decision this gate does
  // not own.
  const counterPath = join(starter, 'app', 'islands', 'my-counter.tsx');
  const counterSource = await readFile(counterPath, 'utf8');
  const firstClass = /class="([^"]*)"/.exec(counterSource);
  if (firstClass === null) {
    throw new Error(
      'Packed starter island my-counter.tsx carries no class attribute — the utility ' +
        'gate cannot state its edit:\n' +
        counterSource.slice(0, 400),
    );
  }
  await writeFile(
    counterPath,
    counterSource.replace(
      `class="${firstClass[1]}"`,
      `class="${firstClass[1]} ${STARTER_ISLAND_UTILITY}"`,
    ),
  );

  // The scaffold ships no app/components directory (its structure is
  // head/islands/layout/routes/styles), so the appliance creates the
  // directory its UI lab lives in before writing the pair.
  await mkdir(join(starter, 'app', 'components'), { recursive: true });
  await writeFile(join(starter, 'app', 'components', 'ui-lab.tsx'), UI_LAB_COMPONENT);
  await writeFile(join(starter, 'app', 'routes', 'ui-lab.tsx'), UI_LAB_ROUTE);

  const installStarter = await runConsumer('pnpm', ['install', '--no-frozen-lockfile'], starter, {
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  if (!installStarter.success) {
    throw new Error(`UI-appliance dependency install failed:\n${installStarter.output}`);
  }
  await assertConsumerDoesNotResolveIntoRepository(join(tmp, 'node_modules'), 'Packed UI consumer');
  await assertConsumerDoesNotResolveIntoRepository(
    join(starter, 'node_modules'),
    'Packed UI consumer',
  );

  // Read the installed package's own sheet bytes: the emitted assets are
  // compared against THESE bytes (the package the appliance installed), never
  // against a repository copy.
  const starterRequire = createRequire(join(starter, 'package.json'));
  const uiModulePath = starterRequire.resolve('@openelement/ui/open-button');
  const uiSheetPath = uiModulePath.replace(/\.js$/, '.css');
  const uiSheet = await readFile(uiSheetPath, 'utf8');
  if (!uiSheet.includes('.btn[hidden]')) {
    throw new Error(
      `Installed @openelement/ui open-button sheet at ${uiSheetPath} lost its authored ` +
        'markers — the packed package is not the artifact this gate expects',
    );
  }
  return { starter, uiSheet, uiSheetPath };
}
