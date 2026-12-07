// Single-file cohesion is a deliberate trade against small-parts granularity (comply-or-explain, design-principles.md:16-19): the packed-Element consumer proof is ONE qualification lifecycle — fresh-tarball assertion, one hermetic npm install, one scratch author project, one packed-declaration walk, then the generated Vite, generated-CE and packed-shadow legs whose real-browser assertions all read that same installed tree through one local HTTP server — so splitting per leg would fork the install, freshness, teardown and boundary scans; the boundary is that it qualifies the PACKED tarballs only (no workspace source, no router installed) and each leg states its own scope limits instead of claiming the M12/M13 matrices.
/** Packed Element generated author -> Vite compile -> separate plain-HTML browser proof (#1338). */
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { strict as assert } from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { assertPackedTarballsFresh } from './consumer-packaged-shared.ts';
import { buildPackedBoard } from './consumer-packaged-element-board.ts';
import { runPackedElementCompileLegs } from './consumer-packaged-element-compile-legs.ts';
import { stagePackedShadowLeg } from './consumer-packaged-element-shadow-leg.ts';
import { provePackedShadowBrowsers } from './consumer-packaged-element-shadow-matrix.ts';

const root = resolve(import.meta.dirname!, '../..');
const elementTarball = join(
  root,
  'packages',
  'element',
  `openelement-element-${PACKAGE_VERSION}.tgz`,
);
const compilerTarball = join(
  root,
  'packages',
  'compiler',
  `openelement-compiler-${PACKAGE_VERSION}.tgz`,
);
const protocolTarball = join(
  root,
  'packages',
  'protocol',
  `openelement-protocol-${PACKAGE_VERSION}.tgz`,
);
await assertPackedTarballsFresh([elementTarball, compilerTarball, protocolTarball]);
const author = await mkdtemp(join(tmpdir(), 'oe-element-author-'));
const consumer = await mkdtemp(join(tmpdir(), 'oe-element-html-'));
try {
  const { counterAssets, declarationWalk } = await runPackedElementCompileLegs({
    author,
    consumer,
    elementTarball,
    compilerTarball,
    protocolTarball,
  });

  await buildPackedBoard(author, consumer);

  // Qualification server on node:http via the shared fetch adapter.
  const counterAssetPaths = new Set(counterAssets.map((file) => `/assets/${file}`));
  let serverOrigin = '';
  const serve = await import('../../packages/router/src/internal/node-http.ts');
  const server: import('node:http').Server = serve.serveFetch({
    hostname: '127.0.0.1',
    port: 0,
    handler: async (request) => {
      const path = new URL(request.url).pathname;
      const files: Record<string, string> = {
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
      const file = counterAssetPaths.has(path) ? path.slice(1) : (files[path] ?? 'index.html');
      return new Response(await readFile(join(consumer, file), 'utf8'), {
        headers: {
          'content-type': /\.js$/.test(file)
            ? 'text/javascript'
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
