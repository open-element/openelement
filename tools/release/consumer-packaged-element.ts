import { proveOrderEmbed, proveOrderScopes } from './consumer-packaged-element-embed.ts';
import ts from 'typescript';
import { buildOrderHosts, proveOrderHosts } from './consumer-packaged-element-orders.ts';
import { provePackedShadowBrowsers } from './consumer-packaged-element-shadow-matrix.ts';
import { stagePackedShadowLeg } from './consumer-packaged-element-shadow-leg.ts';
import { buildPackedBoard } from './consumer-packaged-element-board.ts';
import { chromium, firefox, webkit } from '@playwright/test';
import { join, basename } from 'node:path';
import { strict as assert } from 'node:assert/strict';
import { mkdtemp, readFile, rm, cp, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolvePackedAppTarballs } from './consumer-packaged-tarballs.ts';
import { walkPackedDeclarations } from './consumer-packaged-graphs.ts';
import { runConsumerOrThrow, CONSUMER_NPM_FLAGS } from './consumer-packaged-process.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { fileURLToPath } from 'node:url';

/**
 * the author/Vite-compile and
 * generated-CE legs of the packed-Element consumer proof
 * (tools/release/consumer-packaged-element.ts).
 *
 * One scratch author project installed from the packed tarballs only: the
 * standalone Vite example compiles through the packed compiler's plugin, its
 * production output is staged in the plain-HTML consumer tree, the packed
 * declaration graph is walked, and the generated Native Custom Element
 * registers and upgrades from plain HTML.
 */

/** Inputs owned by the entry: the scratch trees and the three packed tarballs. */
interface PackedElementCompileInput {
  author: string;
  consumer: string;
  elementTarball: string;
  compilerTarball: string;
  protocolTarball: string;
}

/** Production asset names and the packed declaration-walk verdict. */
interface PackedElementCompileResult {
  counterAssets: string[];
  declarationWalk: ReturnType<typeof walkPackedDeclarations>;
}

/** See the file header; runs the packed-compile legs in their original order. */
async function runPackedElementCompileLegs(
  input: PackedElementCompileInput,
): Promise<PackedElementCompileResult> {
  const { author, consumer, elementTarball, compilerTarball, protocolTarball } = input;
  const example = fileURLToPath(new URL('../../examples/standalone-vite/', import.meta.url));
  await cp(example, author, {
    recursive: true,
    filter: (source) => !['node_modules', 'dist', 'package-lock.json'].includes(basename(source)),
  });

  const manifestPath = join(author, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.devDependencies.vite, ROOT_DEV_PINS.vite, 'standalone example Vite pin');
  manifest.dependencies['@openelement/element'] = `file:${elementTarball}`;
  manifest.devDependencies['@openelement/compiler'] = `file:${compilerTarball}`;
  // Element and Compiler's transitive pin must resolve to the candidate before publish.
  manifest.dependencies['@openelement/protocol'] = `file:${protocolTarball}`;
  await writeFile(manifestPath, JSON.stringify(manifest));
  await runConsumerOrThrow(
    'npm',
    ['install', ...CONSUMER_NPM_FLAGS, '--fetch-retries=1', '--fetch-timeout=30000'],
    author,
  );
  assert(
    !(await stat(join(author, 'node_modules/@openelement/router')).then(
      () => true,
      () => false,
    )),
    'Router must not be installed',
  );
  // Vite loads the copied example config. The qualification adds graph
  // inspection and source maps without introducing test plugins in the example.
  await writeFile(
    join(author, 'build-packed-counter.js'),
    `import { build } from 'vite';

await build({
  build: { sourcemap: true },
  plugins: [{
    name: 'proof-module-boundary',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id)) this.error('Browser tooling leak: ' + id);
      }
    },
  }],
});`,
  );
  await runConsumerOrThrow('node', ['build-packed-counter.js'], author);
  // Follow local and external declaration edges from the browser entry through
  // the shared packed-declaration walker, rather than rejecting separate
  // supported tooling declarations elsewhere in the package: every specifier
  // is leak-scanned and every type-bearing edge must resolve to a packed
  // declaration (side-effect-only imports carry no type surface and stay out
  // of the resolution walk, exactly as in the router/ui legs).
  const declarationWalk = walkPackedDeclarations({
    entries: [join(author, 'node_modules/@openelement/element/src/index.d.ts')],
  });
  if (declarationWalk.problems.length > 0) {
    throw new Error(
      `Packed element declaration graph violations:\n${declarationWalk.problems.join('\n')}`,
    );
  }
  const dist = join(author, 'dist');
  const assets = join(dist, 'assets');
  const counterAssets = await readdir(assets);
  let hasAuthoredSource = false;
  for (const file of counterAssets.filter((name) => name.endsWith('.js'))) {
    const js = await readFile(join(assets, file), 'utf8');
    assert(
      ts
        .preProcessFile(js)
        .importedFiles.every(
          ({ fileName }) =>
            !/workspace:|@openelement\/(?:router|compiler)\/(?:vite|cli)|^node:/.test(fileName),
        ),
      'compiled browser artifact boundary',
    );
    const map = JSON.parse(await readFile(join(assets, `${file}.map`), 'utf8'));
    hasAuthoredSource ||= map.sources.some((source: string) => source.endsWith('/counter.tsx'));
  }
  assert(hasAuthoredSource, 'authored source map must survive');
  await cp(dist, consumer, { recursive: true });

  // ---- M09-1b: a second packed generated Native Custom Element consumer ----
  //
  // This leg proves the generated page-component path end to end on the SAME
  // installed tarballs: the
  // packed compiler's generated-element lane emits the CE tail for an
  // island-shaped module, the emitted module's
  // `@openelement/element/internal/compiled/generated-element/shell` specifier
  // resolves to the packed shell, and the class registers and upgrades in a
  // browser. No router is installed: the site fact is the host capability the
  // compiler plugin accepts, and the island policy statement carries the
  // statement shape the lane admits (the router-hosted form is pinned by
  // `packages/router/__tests__/generated-element-site.test.ts`).
  await writeFile(
    join(author, 'profile.tsx'),
    `// The island policy statement the generated lane admits. This project has no
// router, so the factory is local; the lane checks the statement shape
// (\`export const openElement = defineIslandConfig({ ... })\`), not the binding.
function defineIslandConfig(config) { return config; }
export const openElement = defineIslandConfig({ tag: 'proof-profile', hydrate: 'only', root: 'light' });

export default function ProofProfile() {
  return <article id="proof-profile">generated native element</article>;
}
`,
  );
  await writeFile(
    join(author, 'register-generated.js'),
    `import ProofProfile from './profile.tsx'; customElements.define('proof-profile', ProofProfile);`,
  );
  await writeFile(
    join(author, 'vite.generated.config.js'),
    `import {element} from '@openelement/compiler/vite';
export default {
  plugins: [
    element({
      generatedElementSite: (moduleId) =>
        moduleId === 'profile.tsx' ? { tag: 'proof-profile', root: 'light' } : null,
    }),
    {name:'proof-generated-module-boundary',generateBundle(){for(const id of this.getModuleIds()){if(/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id))this.error('Browser tooling leak: '+id)}}},
  ],
  build:{sourcemap:true,lib:{entry:'register-generated.js',formats:['es'],fileName:'generated'}},
};`,
  );
  await runConsumerOrThrow(
    'node',
    ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.generated.config.js'],
    author,
  );
  const packedShell = join(
    author,
    'node_modules/@openelement/element/src/internal/compiled/generated-element/shell.js',
  );
  assert(
    await stat(packedShell).then(
      () => true,
      () => false,
    ),
    'the packed Element tarball must ship the generated-element shell',
  );
  const generatedJs = await readFile(join(author, 'dist/generated.js'), 'utf8');
  assert(
    ts
      .preProcessFile(generatedJs)
      .importedFiles.every(
        ({ fileName }) =>
          !/workspace:|@openelement\/(?:router|compiler)\/(?:vite|cli)|^node:/.test(fileName),
      ),
    'generated browser artifact boundary',
  );
  await writeFile(join(consumer, 'generated.js'), generatedJs);
  await writeFile(
    join(consumer, 'generated.html'),
    '<!doctype html><proof-profile></proof-profile><script type="module" src="/generated.js"></script>',
  );

  return { counterAssets, declarationWalk };
}

// Single-file cohesion is a deliberate trade against small-parts granularity (comply-or-explain, design-principles.md:16-19): the packed-Element consumer proof is ONE qualification lifecycle — fresh-tarball assertion, isolated author and consumer installs, one scratch author project, one packed-declaration walk, then the generated Vite, generated-CE and packed-shadow legs whose real-browser assertions all read that same installed tree through loopback HTTP servers — so splitting per leg would fork the install, freshness, teardown and boundary scans; the boundary is that it qualifies the PACKED tarballs only (no workspace source, no router installed) and each leg states its own scope limits instead of claiming the M12/M13 matrices.
/** Packed Element generated author -> Vite compile -> separate plain-HTML browser proof (#1338). */

const [element, compiler, protocol] = await resolvePackedAppTarballs([
  '@openelement/element',
  '@openelement/compiler',
  '@openelement/protocol',
]);
const author = await mkdtemp(join(tmpdir(), 'oe-element-author-'));
const consumer = await mkdtemp(join(tmpdir(), 'oe-element-html-'));
try {
  const { counterAssets, declarationWalk } = await runPackedElementCompileLegs({
    author,
    consumer,
    elementTarball: element.path,
    compilerTarball: compiler.path,
    protocolTarball: protocol.path,
  });

  await buildPackedBoard(author, consumer);
  const orders = await buildOrderHosts(author, consumer, element.path, protocol.path);

  // Qualification server on node:http via the shared fetch adapter.
  const counterAssetPaths = new Set(counterAssets.map((file) => `/assets/${file}`));
  let serverOrigin = '';
  const serve = await import('../../packages/router/src/internal/node-http.ts');
  const server: import('node:http').Server = serve.serveFetch({
    hostname: '127.0.0.1',
    port: 0,
    handler: async (request) => {
      const { pathname: path, searchParams } = new URL(request.url);
      const files: Record<string, string> = {
        ...orders.routes,
        '/generated.js': 'generated.js',
        '/generated': 'generated.html',
        '/board': 'board.html',
        '/board-upgrade': 'board-upgrade.html',
        '/board.js': 'board.js',
        '/board.js.map': 'board.js.map',
        '/shadow.js': 'shadow.js',
        '/shadow.js.map': 'shadow.js.map',
        '/shadow-s3': 'shadow-s3.html',
        '/shadow-mismatch': 'shadow-mismatch.html',
        '/shadow-mismatch-control': 'shadow-mismatch-control.html',
        '/shadow-seed': 'shadow-seed.html',
        '/shadow-seed-mismatch': 'shadow-seed-mismatch.html',
      };
      const remote = path.startsWith('/vendor/v1/');
      const resource = remote ? orders.routes[path.slice('/vendor/v1'.length)] : undefined;
      if (remote && !resource)
        return new Response(null, { status: 404, headers: { 'access-control-allow-origin': '*' } });
      const file =
        resource ?? (counterAssetPaths.has(path) ? path.slice(1) : (files[path] ?? 'index.html'));
      return new Response(await readFile(join(consumer, file), 'utf8'), {
        headers: {
          ...(remote && !searchParams.has('deny-cors')
            ? { 'access-control-allow-origin': '*' }
            : {}),
          'content-type': /\.js$/.test(file)
            ? 'text/javascript'
            : file.endsWith('.css')
              ? 'text/css'
              : file.endsWith('.svg')
                ? 'image/svg+xml'
                : /\.map$/.test(file)
                  ? 'application/json'
                  : 'text/html',
        },
      });
    },
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  serverOrigin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    for (const type of [chromium, firefox, webkit]) {
      const browser = await type.launch({ headless: true });
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const response = await page.goto(serverOrigin);
        assert.strictEqual(response?.status(), 200);
        const button = page.locator('proof-counter button');
        await button.waitFor();
        assert.strictEqual(await button.textContent(), 'Count: 0');
        assert.strictEqual(await button.getAttribute('title'), '0');
        await button.click();
        await page.waitForFunction(
          () =>
            document.querySelector('proof-counter')?.shadowRoot?.querySelector('button')
              ?.textContent === 'Count: 1',
        );
        assert.strictEqual(await button.textContent(), 'Count: 1');
        assert.strictEqual(await button.getAttribute('title'), '1');
        await proveOrderHosts(page, serverOrigin);
        await proveOrderScopes(page, serverOrigin);
        await proveOrderEmbed(page, serverOrigin + '/vendor/v1/', orders, serve.serveFetch);
        assert.deepEqual(errors, []);
        console.log(
          `PASS ${type.name()} ${browser.version()}: packed standalone Vite example registered and updated 0 → 1`,
        );
      } finally {
        await browser.close();
      }
    }
    // M09-1b is LOCAL evidence on one engine: the packed generated component
    // registers and upgrades from plain HTML. A multi-engine matrix is M13.
    const generatedBrowser = await chromium.launch({ headless: true });
    try {
      const page = await generatedBrowser.newPage();
      await page.goto(`${serverOrigin}/generated`);
      await page.locator('proof-profile #proof-profile').waitFor();
      assert.strictEqual(
        await page.locator('proof-profile').textContent(),
        'generated native element',
      );
      assert.strictEqual(
        await page.evaluate(() => typeof (customElements.get('proof-profile') as unknown)),
        'function',
      );
      assert.strictEqual(
        await page.evaluate(
          () =>
            document.querySelector('proof-profile') instanceof
            (customElements.get('proof-profile') as CustomElementConstructor),
        ),
        true,
      );
      console.log(
        'PASS chromium (packed, LOCAL): generated Native Custom Element registered and upgraded from plain HTML',
      );
    } finally {
      await generatedBrowser.close();
    }

    // ---- M12 S3 slice: packed shadow-root generated island ----
    //
    // This packed qualification leg builds the packed
    // generated lane the S3 assertions need: a shadow-root generated island with
    // a compiler-emitted host producer, a Node SSR artifact (packed compiler +
    // packed shell), a browser bundle with an external source map, and then
    // asserts on the installed tarballs' output only: no `__partProgram`, exact
    // server SSR bytes preserved through parse/claim, zero claim-period
    // mutations, pre-activation input retention, and a decodable authored map.
    // The authored S2 Board runs on these same tarballs in each engine below.

    const { serverHostHtml, shadowMapEvidence } = await stagePackedShadowLeg({
      author,
      consumer,
    });

    // M12-S3 + M12-S2: packed shadow generated island — SSR bytes -> browser
    // parse -> claim -> keyed list/condition updates. The observer and the
    // pre-activation input are installed by the inline classic script, so both
    // happen before the deferred module runs. Old assertions are kept verbatim
    // per engine; the S2 update checks are appended to the same leg.
    await provePackedShadowBrowsers({ serverOrigin, serverHostHtml, shadowMapEvidence });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server ? server.close((error) => (error ? reject(error) : resolve())) : resolve(),
    );
    server?.closeAllConnections();
  }
  console.log(
    `PASS: Router absent, browser module graph clean, ${declarationWalk.modules} declaration modules checked, source map retained`,
  );
} finally {
  await rm(author, { recursive: true });
  await rm(consumer, { recursive: true });
}
