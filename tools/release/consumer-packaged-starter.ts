import { assertUiLabBuildArtifacts } from './consumer-packaged-ui-app-build-assertions.ts';
import { assembleUiAppliance } from './consumer-packaged-ui-app-appliance.ts';
import { qualifyPackedDiagnosticsCompatibility } from './packed-diagnostics-compat.ts';
import {
  type PackedStarterSetup,
  preparePackedStarter,
  stageShowcaseStarter,
  installPackedStarterDependencies,
} from './consumer-packaged-starter-setup.ts';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import {
  runProcess,
  runPackedBrowsers,
  assertConsumerDoesNotResolveIntoRepository,
  BUILD_TIMEOUT_MS,
  NPM_INSTALL_TIMEOUT_MS,
} from './consumer-packaged-process.ts';
import { exerciseServer } from './consumer-packaged-server.ts';
import { join } from 'node:path';
import { cp, mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extractStaticModuleSpecifiers } from '../lib/typescript-ast.ts';
import { attributeValue, findTagsNamed } from '../lib/built-html.ts';
import { existsSync, readdirSync } from 'node:fs';

/**
 * the real SSG build and build-artifact
 * assertions of the packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * Runs the starter's own `build` script against the packed adapter and
 * asserts the emitted request-time server entry, the structured build
 * manifest (3 page routes + 1 API route, no page errors), the prerendered
 * index/about pages and the public asset copy; the generated SSR bundle must
 * import only the starter's product dependency surface.
 */

//
// The packed starter must resolve exclusively through its package.json
// dependency surface: any @openelement/* bare specifier surviving in the
// built SSR bundle outside that surface would only resolve through workspace
// aliases a real consumer does not have.

function isBareSpecifier(specifier: string): boolean {
  return (
    !specifier.startsWith('.') &&
    !specifier.startsWith('/') &&
    !specifier.startsWith('file:') &&
    !specifier.startsWith('http:') &&
    !specifier.startsWith('https:') &&
    !specifier.startsWith('data:') &&
    !specifier.startsWith('node:') &&
    !specifier.startsWith('npm:')
  );
}

function isCoveredByDependency(specifier: string, dependencies: Record<string, string>): boolean {
  if (Object.hasOwn(dependencies, specifier)) return true;
  return Object.keys(dependencies).some((name) => specifier.startsWith(`${name}/`));
}

function findMissingGeneratedImports(
  source: string,
  dependencies: Record<string, string>,
): string[] {
  const specifiers = new Set<string>();
  for (const { value } of extractStaticModuleSpecifiers(source)) {
    if (isBareSpecifier(value)) specifiers.add(value);
  }
  return [...specifiers]
    .filter((specifier) => !isCoveredByDependency(specifier, dependencies))
    .sort();
}

/** See the file header; runs and asserts the packed starter build. */
async function runPackedStarterBuild(
  starter: string,
  generatedDependencies: Record<string, string>,
): Promise<void> {
  // Lifecycle leg 4 — build: the packed starter must run the real SSG build.
  const build = await runProcess('pnpm', ['run', 'build'], starter, {
    timeoutMs: BUILD_TIMEOUT_MS,
  });
  if (!build.success) throw new Error(`Packed starter SSG build failed:\n${build.output}`);

  // A green exit alone is not enough: the packed starter must actually emit
  // the request-time server entry. The starter's /404 route renders
  // request-time, so a build that skips the server bundle would silently drop
  // it.
  const serverEntry = join(starter, 'dist', 'server', 'index.js');
  if (!existsSync(serverEntry)) {
    throw new Error(
      `Packed starter SSG build emitted no request-time server entry: ${serverEntry}`,
    );
  }

  // Structured build manifest: the packed build must report the showcase
  // route surface (#1530) — index and the zero-JS About page as pages plus
  // the styled 404 (#923); /api/ping as the one API route — with no per-page
  // errors.
  const buildEvidencePath = join(starter, '.openElement', 'build-artifacts.json');
  if (!existsSync(buildEvidencePath)) {
    throw new Error('Packed starter build emitted no structured build manifest.');
  }
  const buildEvidence = JSON.parse(await readFile(buildEvidencePath, 'utf8')) as {
    success?: boolean;
    manifest?: { routes?: Array<{ kind?: string; path?: string }> };
    pages?: Array<{ path?: string; errors?: string[] }>;
  };
  const manifestRoutes = buildEvidence.manifest?.routes ?? [];
  const pageRoutes = manifestRoutes.filter((route) => route.kind === 'page');
  const apiRoutes = manifestRoutes.filter((route) => route.kind === 'api');
  if (
    buildEvidence.success !== true ||
    pageRoutes.length !== 3 ||
    apiRoutes.length !== 1 ||
    (buildEvidence.pages ?? []).some((page) => (page.errors?.length ?? 0) > 0)
  ) {
    throw new Error(
      'Packed starter structured build manifest did not contain the expected page/API surface:\n' +
        JSON.stringify(buildEvidence, null, 2),
    );
  }

  // Prerendered output: the static home and the zero-JS About page must be
  // prerendered, and the public asset must be copied.
  const indexHtmlPath = join(starter, 'dist', 'index.html');
  if (!existsSync(indexHtmlPath)) {
    throw new Error('Packed starter build emitted no prerendered dist/index.html');
  }
  const indexHtml = await readFile(indexHtmlPath, 'utf8');
  for (const marker of ['Rendered before JavaScript arrives', 'Interactive island']) {
    if (!indexHtml.includes(marker)) {
      throw new Error(`Packed starter dist/index.html missing marker: ${marker}`);
    }
  }
  // Showcase delivery (#1530 + #1558): the authored tokens/recipes sheets
  // ride the build as content-addressed client assets, and the static page
  // declares them as marked external links — never a JS-embedded style blob
  // (that form retired with css``), never inline text (retired for every
  // URL-addressable sheet with the alpha15 S lane).
  const clientAssets = join(starter, 'dist', 'client', 'assets');
  const emittedSheets = existsSync(clientAssets)
    ? readdirSync(clientAssets).filter((name) => name.endsWith('.css'))
    : [];
  if (emittedSheets.length === 0) {
    throw new Error(
      'Packed starter build emitted no content-addressed client css asset ' +
        `(expected at least one under ${clientAssets})`,
    );
  }
  // Showcase delivery (#1530 + #1558; alpha15 S lane S-C1.2/S-C1.4): the
  // build emits the theme sheet and the component sheets as
  // content-addressed client assets, and the static page DECLARES them as
  // marked external stylesheet links — the zero-JS page is styled by those
  // links alone. The inline
  // `<style data-oe-static-styles>` fallback is retired for every
  // URL-addressable sheet (#1609), so this page's marker is a link and never
  // style text. Measured on the built appliance: six marked links, no
  // `<style>` tag.
  const declaredHrefs = findTagsNamed(indexHtml, 'link')
    .filter(
      (tag) =>
        attributeValue(tag, 'rel') === 'stylesheet' &&
        attributeValue(tag, 'data-oe-static-styles') !== undefined,
    )
    .map((tag) => attributeValue(tag, 'href'))
    .filter((href): href is string => href !== undefined);
  if (declaredHrefs.length === 0) {
    throw new Error(
      'Packed starter dist/index.html declares no marked external stylesheet link — ' +
        'the static page must be styled without JavaScript',
    );
  }
  for (const href of declaredHrefs) {
    if (!/^\/client\/assets\/[0-9a-f]{12}\.css$/.test(href)) {
      throw new Error(
        'Packed starter dist/index.html declares a stylesheet that is not a ' +
          `content-addressed client asset: ${href}`,
      );
    }
    if (!existsSync(join(starter, 'dist', href.slice(1)))) {
      throw new Error(`Packed starter declared stylesheet ${href} was not emitted`);
    }
  }
  if (/<style[^>]*data-oe-static-styles/.test(indexHtml)) {
    throw new Error(
      'Packed starter dist/index.html inlines a marked stylesheet for a URL-addressable ' +
        'sheet — the inline fallback retired with S-C1.2/S-C1.4',
    );
  }
  const aboutHtmlPath = join(starter, 'dist', 'about', 'index.html');
  if (!existsSync(aboutHtmlPath)) {
    throw new Error('Packed starter build did not prerender the zero-JS About page');
  }
  const aboutHtml = await readFile(aboutHtmlPath, 'utf8');
  if (!aboutHtml.includes('Static first, interactive where it counts')) {
    throw new Error('Packed starter dist/about/index.html missing the About heading');
  }
  if (!existsSync(join(starter, 'dist', 'openelement-mark.svg'))) {
    throw new Error('Packed starter build did not copy the public asset dist/openelement-mark.svg');
  }

  // Dependency-surface boundary: the generated SSR bundle must import only
  // the starter's package.json dependency surface. A surviving
  // @openelement/* bare specifier outside that surface would resolve only
  // through workspace aliases — the packed starter must never need them.
  const ssrBundlePath = join(starter, 'dist', 'server', 'entry.js');
  if (!existsSync(ssrBundlePath)) {
    throw new Error(`Packed starter build emitted no SSR bundle: ${ssrBundlePath}`);
  }
  const ssrBundle = await readFile(ssrBundlePath, 'utf8');
  const missingGeneratedImports = findMissingGeneratedImports(ssrBundle, generatedDependencies);
  const missingProductImports = missingGeneratedImports.filter((specifier) =>
    specifier.startsWith('@openelement/'),
  );
  if (missingProductImports.length > 0) {
    throw new Error(
      'Packed starter SSR bundle leaks non-product OpenElement imports. ' +
        'A consumer must not need internal package aliases.\n' +
        missingProductImports.map((specifier) => `- ${specifier}`).join('\n'),
    );
  }
  if (missingGeneratedImports.length > 0) {
    console.log(
      'Packed starter bundle references third-party runtime dependencies; their published ' +
        'dependency metadata is validated by the install legs.',
    );
  }
  console.log(`Packed starter SSG build passed for ${PACKAGE_VERSION}.`);
}

/**
 * The starter check runs the starter and UI appliance from the packaged
 * Create CLI. The npm scaffold host installs the retained release tarballs
 * outside the repository. Each app is a sibling of that host and owns a
 * separate pnpm install pinned to those tarballs.
 *
 * The starter checks its shipped scripts, HTTP and browser behavior, preview
 * refusal and package boundaries. The scaffold host also checks the public
 * Protocol diagnostics API.
 */

async function main(): Promise<void> {
  const buildOnly = process.argv.includes('--build-only');
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-starter-'));
  try {
    const setup = await preparePackedStarter(tmp);
    const uiSetup = process.argv.includes('--with-ui')
      ? { ...setup, starter: join(tmp, 'ui-starter') }
      : undefined;
    // Start the UI appliance from pristine scaffold bytes before the starter
    // installs dependencies or generates build output.
    if (uiSetup) await cp(setup.starter, uiSetup.starter, { recursive: true });
    const { starter } = setup;
    const generatedDependencies = await stageShowcaseStarter(starter, setup.tarballFor);
    await installPackedStarterDependencies(setup, {
      installLabel: 'Starter',
      consumerLabel: 'Packed consumer',
      checkDevServerOverrides: true,
    });

    if (!buildOnly) {
      // Lifecycle leg 1 — dev: the packed starter must boot the real vite dev
      // server (through the starter's `oe dev` script, the router bin's own dev
      // subcommand) and SSR-render the index route over HTTP, not just exit
      // green. The flags are the ones `oe dev` parses and forwards to Vite.
      // The host is pinned: vite's default 'localhost' binding is IPv6-first on
      // some platforms while the HTTP probes target 127.0.0.1.
      await exerciseServer({
        label: 'Packed starter dev server',
        launch: (port) => ({
          command: 'pnpm',
          args: ['run', 'dev', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
        }),
        cwd: starter,
        probes: [
          ['/', 'Rendered before JavaScript arrives'],
          ['/about', 'client/open-page-hmr.js'],
          ['/client/open-page-hmr.js', 'open:page-text'],
        ],
      });

      // Lifecycle leg 2 — typecheck: `tsc --noEmit` through the starter's own
      // script.
      const typecheck = await runProcess('pnpm', ['run', 'typecheck'], starter);
      if (!typecheck.success) {
        throw new Error(`Packed starter typecheck failed:\n${typecheck.output}`);
      }
      console.log(`Packed starter typecheck passed for ${PACKAGE_VERSION}.`);

      // Lifecycle leg 3 — run the starter's shipped Node test for /api/ping.
      const test = await runProcess('pnpm', ['run', 'test'], starter);
      if (!test.success) throw new Error(`Packed starter test script failed:\n${test.output}`);
      console.log('Packed starter test script passed.');
    }

    await runPackedStarterBuild(starter, generatedDependencies);

    if (buildOnly) {
      console.log(
        `STARTER-BUILD-OK ${PACKAGE_VERSION} (build-only: server/browser/diagnostics legs skipped)`,
      );
      return;
    }
    await exerciseServer({
      label: 'Packed starter start server',
      launch: () => ({ command: 'pnpm', args: ['run', 'start'] }),
      cwd: starter,
      probes: [['/', 'Rendered before JavaScript arrives']],
      afterReady: (url) =>
        runPackedBrowsers('tests/e2e/starter-smoke', 'test', url, join(tmp, 'browser-results')),
    });
    // Lifecycle leg 7 — preview, through the router bin the starter's scripts
    // call: the starter ships a request-time route, so preview is a fail-closed
    // refusal that points at `start` (#601). A silent static-only preview would
    // be wrong, and the starter no longer offers a preview script at all.
    // Invoked through `npm exec` like the packed create bin above, so the shim
    // resolves on every host (a raw `node_modules/.bin/openelement` path has no
    // `.cmd` form on Windows).
    const preview = await runProcess(
      'npm',
      ['exec', 'openelement', '--', 'start', '--mode=preview'],
      starter,
      { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: setup.npmEnv },
    );
    if (
      preview.success ||
      !preview.output.includes('request-time routes') ||
      !preview.output.includes('Use: oe start')
    ) {
      throw new Error(
        `Packed router bin preview must fail closed with start guidance for a dynamic app:\n${preview.output}`,
      );
    }
    console.log('Packed router bin preview fail-closed guidance passed.');

    await assertConsumerDoesNotResolveIntoRepository(
      join(starter, 'node_modules'),
      'Packed consumer',
    );
    await qualifyPackedDiagnosticsCompatibility(starter, setup.scaffoldHost);
    if (uiSetup) await qualifyPackedUiAppliance(uiSetup);
  } finally {
    await rm(tmp, { recursive: true }).catch(() => undefined);
  }
}

async function qualifyPackedUiAppliance(setup: PackedStarterSetup): Promise<void> {
  const { starter, uiSheet, uiSheetPath } = await assembleUiAppliance(setup);

  // Lifecycle leg 1 — dev: the packed adapter must boot the real vite dev
  // server (through the starter's `oe dev` script, the router bin's own dev
  // subcommand) and SSR-render the appliance page over HTTP. Without the
  // packageIslands → ssr.noExternal wiring (KR-10(a)) this leg dies with
  // `Unknown file extension ".css"` from Node's ESM loader; without the dev
  // style-edge intake it dies at the `.css` module's default export. The DSD
  // marker proves the component sheets reached the rendered shadow roots.
  await exerciseServer({
    label: 'Packed UI appliance dev server',
    launch: (port) => ({
      command: 'pnpm',
      args: ['run', 'dev', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
    }),
    cwd: starter,
    probes: [
      ['/', 'Rendered before JavaScript arrives'],
      ['/ui-lab', '<open-button'],
      ['/ui-lab', '<open-dialog'],
      ['/ui-lab', '<open-code-block'],
      ['/ui-lab', 'data-oe-static-styles'],
      // S-C1.3/S-C1.4 contract: a package component's file-backed sheet is
      // served as an EXTERNAL dev resource and declared by a marked link —
      // its authored text is never inlined into the HTML.
      ['/ui-lab', '.openElement/authored-css.'],
    ],
  });

  // Lifecycle leg 2 — typecheck: the appliance's own `tsc --noEmit` against
  // the packed UI declarations.
  const typecheck = await runProcess('pnpm', ['run', 'typecheck'], starter);
  if (!typecheck.success) {
    throw new Error(`Packed UI appliance typecheck failed:\n${typecheck.output}`);
  }
  console.log(`Packed UI appliance typecheck passed for ${PACKAGE_VERSION}.`);

  // Lifecycle leg 3 — build: the packed adapter must run the real SSG build.
  // This is the KR-10(b) detector: the package island's sheet imports reach
  // the bundler as module edges, and without the style-edge intake the build
  // fails at MISSING_EXPORT (`"default" is not exported by
  // ".../open-button.css"`).
  const build = await runProcess('pnpm', ['run', 'build'], starter, {
    timeoutMs: BUILD_TIMEOUT_MS,
  });
  if (!build.success) throw new Error(`Packed UI appliance SSG build failed:\n${build.output}`);

  await assertUiLabBuildArtifacts(starter, uiSheet, uiSheetPath);
  console.log(`Packed UI appliance SSG build passed for ${PACKAGE_VERSION}.`);

  // Lifecycle leg 4 — start: serve the built output through the documented
  // local entry (cli/start) and assert the appliance page over HTTP.
  await exerciseServer({
    label: 'Packed UI appliance start server',
    launch: () => ({ command: 'pnpm', args: ['run', 'start'] }),
    cwd: starter,
    probes: [
      ['/', 'Rendered before JavaScript arrives'],
      ['/ui-lab', '<open-button'],
      ['/ui-lab', '/client/assets/'],
      ['/ui-lab', 'data-oe-static-styles'],
    ],
    afterReady: (baseUrl) =>
      runPackedBrowsers('tests/e2e/starter-smoke', 'test', baseUrl, join(setup.tmp, 'ui-results'), {
        variant: 'ui',
      }),
  });
}

await main();
