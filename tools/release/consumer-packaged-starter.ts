/**
 * Packed-artifact starter consumer walkthrough.
 *
 * The observational rule for packaging defects: qualify the PACKED artifact,
 * never the workspace source. This tool installs the five pack:dry-run
 * tarballs into a scratch consumer OUTSIDE the repository (so the router's
 * workspace auto-alias in workspace-alias.ts cannot substitute workspace
 * source for the packed modules), scaffolds the canonical starter through the
 * packed @openelement/create CLI (non-interactive, so the Tailwind-ON
 * default form, #1524), installs the starter's own dependency
 * surface through pnpm (the @openelement/* pins rewired to the same current-
 * SHA tarballs), and then exercises the full external consumer lifecycle
 * exactly as an adopter would on the B5 Node/pnpm surface (ADR-0161):
 *
 *   install  the starter's package.json resolves through a real pnpm install
 *            (the scaffold is package-manager neutral: it pins `vite` itself
 *            at the router's own version and ships no workspace file — the
 *            harness writes its OWN overrides carrier into this scratch tree,
 *            see the pinning block before the install)
 *   dev      the router bin's dev server (`oe dev`) boots and SSR-renders /
 *            over HTTP
 *   typecheck the starter's own `typecheck` script (tsc --noEmit)
 *   test     the starter's own `test` script
 *   build    real SSG build; must emit dist/server/index.js (request-time),
 *            the structured build manifest (3 page routes + 1 API route, no
 *            page errors), the prerendered index and about pages, and the
 *            public asset copy
 *   boundary the generated SSR bundle (dist/server/entry.js) imports only the
 *            starter's product dependency surface — no @openelement/*
 *            specifier outside package.json may survive into the bundle
 *            (a packed starter must never need workspace aliases)
 *   start    the `start` script (the router's `oe` bin) serves
 *            static + request-time + API routes over HTTP
 *   browser  packed three-browser matrix (chromium+firefox+webkit): the
 *            starter island hydrates in place, interaction patches without a
 *            full reload, and request-time navigation renders. One probe
 *            invocation per browser with its own OK marker; any single
 *            browser failure fails the gate (workspace-fixture results never
 *            substitute for this packed consumer).
 *   preview  the router bin's `start --mode=preview` fails closed with start
 *            guidance (the starter is dynamic, #601); the starter ships no
 *            preview script (owner ruling 2026-10-09)
 *   agent    the agent-workflow break/fix round (#1617, alpha15 A8): a
 *            refused style source is introduced, the packed CLI's #1612
 *            envelope is parsed, the fix is derived from public artifacts
 *            alone, and the repaired build must deliver the authored rule
 *            (packed-agent-round.ts)
 *
 * Every leg asserts over-the-wire output, not just a green exit. Gated in CI
 * via the `consumer:packaged` root task (verify:core task chain).
 */

import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertPackedTarballsFresh,
  consumerPnpmOverridesYaml,
  exerciseServer,
  reservePort,
  runConsumer,
} from './consumer-packaged-shared.ts';
import { runAgentWorkflowRound } from './packed-agent-round.ts';
import { PACKAGE_VERSION, RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import { readPackages } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { CREATE_BIN } from './npm-manifest.ts';
import { extractStaticModuleSpecifiers } from '../lib/typescript-ast.ts';
// The scaffold's devDependency pins (#1530 showcase form) — the create CLI's
// embedded copies are anchored by the create tests; this consumer reads the
// same source module so a pin drift fails here, on the packed surface. The
// vite pin is the router's own (VITE_DEV_PIN, above): the neutral scaffold
// declares it directly instead of resolving it through a Vite+ catalog.
import {
  CREATE_VERSION,
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
  TAILWIND_STARTER_PIN,
} from '../../packages/create/src/version.ts';

async function readJson<T = unknown>(path: string | URL): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

const repoRoot = resolve(import.meta.dirname!, '../..');
// Generous ceiling for the starter's real SSG build (vite + nitro); a hung
// packed adapter must fail the tool instead of stalling CI forever.
const BUILD_TIMEOUT_MS = 10 * 60_000;
// A harness budget, never an assertion: a hermetic cold-cache install must be
// able to download the full external tree (vite, typescript, hono). Measured
// 2026-11-23 at ~75KB/s registry throughput, that tree needs >5 minutes, so the
// budget is sized for constrained networks instead of misreading slowness as
// breakage.
const NPM_INSTALL_TIMEOUT_MS = 20 * 60_000;
const BROWSER_TIMEOUT_MS = 5 * 60_000;
// One browser per probe invocation so every starter x browser pair is an
// individually identifiable PASS/FAIL unit in the gate output.
const PACKED_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;
// Cold-cache vite dev can take well over a minute before the first SSR
// response; the dev/start/browser legs share this readiness ceiling.
const SERVER_READY_TIMEOUT_MS = 3 * 60_000;

// ─── Dependency-surface boundary helpers ────────────────────────────────────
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

// ─── Packed three-browser matrix (starter island hydration + continuation) ─
//
// The probe is written INSIDE the generated starter and resolves
// @playwright/test through a devDependency the QUALIFICATION adds to the
// scaffolded manifest before installing (PW_PROBE_PIN below; the shipped
// starter template deliberately carries no browser dependency — owner ruling
// 2026-10-09): node_modules resolution walks up from the probe file, so a
// probe outside the starter has no declaring package.json and fails to resolve
// the import (the alpha.7 CI defect). It runs as a plain node child with
// cwd=starter, matching consumer-packaged-element.ts and the fixture e2e
// tasks.
// Args: <baseUrl> <chromium|firefox|webkit>.

/**
 * The probe's own Playwright pin, added to the scaffolded starter by this gate.
 *
 * Exported so consumer-packaged-starter.test.ts can anchor it against the root
 * manifest's devDependencies['@playwright/test']: CI installs the browser
 * builds for the ROOT pin, so a root upgrade that leaves this copy behind must
 * fail a gate instead of surfacing as a launch failure at the far end of the
 * release train. check-package-graph.ts reads this same declaration out of the
 * file text (probePlaywrightPinFailures), so no comment above it may restate
 * the declaration's assignment pattern — that text anchor takes the FIRST
 * match in the file.
 */
export const PW_PROBE_PIN = '1.59.1';

const PW_STARTER_PROBE_SCRIPT = `import { chromium, firefox, webkit } from '@playwright/test';

const [baseUrl, browserName] = process.argv.slice(2);
const browserType = browserName === 'chromium'
  ? chromium
  : browserName === 'firefox'
  ? firefox
  : browserName === 'webkit'
  ? webkit
  : null;
if (!baseUrl || !browserType) {
  throw new Error('usage: pw-starter-probe.ts <baseUrl> <chromium|firefox|webkit>');
}
const browser = await browserType.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(baseUrl + '/', { waitUntil: 'load' });
  // A full document reload would drop this marker; island interaction must
  // not reload.
  await page.evaluate(() => {
    (globalThis as { __starterContinuation?: string }).__starterContinuation = 'alive';
  });
  // The idle island hydrates in place: the SSR node identity must survive
  // activation and interaction (no re-render, no reload). The packed SSR
  // nests page hosts inside the shell DSD, so the island is found through a
  // shadow-piercing search (same deep traversal the starter-smoke matrix
  // uses) rather than a document-level querySelector.
  const countText = (expected: string): string =>
    '(function(){var deep=function(r){var d=r.querySelector("my-counter");' +
    'if(d)return d;var els=r.querySelectorAll("*");' +
    'for(var k=0;k<els.length;k++){var sh=els[k].shadowRoot;' +
    'if(sh){var f=deep(sh);if(f)return f}}return null;};' +
    'var c=deep(document);' +
    'var s=c&&c.shadowRoot&&c.shadowRoot.querySelector("#count");' +
    'return !!(s&&s.textContent==="' + expected + '");})()';
  await page.waitForFunction(countText('0'), undefined, { timeout: 60000 });
  const count = page.locator('my-counter #count');
  const ssrCount = await count.elementHandle();
  const plus = page.locator('my-counter').getByRole('button', { name: '+' });
  await plus.click();
  await page.waitForFunction(countText('1'), undefined, { timeout: 60000 });
  const activeCount = await count.elementHandle();
  if (!await ssrCount!.evaluate((node, candidate) => node === candidate, activeCount)) {
    throw new Error('starter island re-rendered instead of claiming the SSR node');
  }
  const marker = await page.evaluate(() =>
    (globalThis as { __starterContinuation?: string }).__starterContinuation ?? null
  );
  if (marker !== 'alive') throw new Error('starter island interaction caused a full reload');
  // Static navigation through the packed server output (the showcase About
  // page is the zero-JS static route).
  await page.goto(baseUrl + '/about', { waitUntil: 'load' });
  await page.getByText('Static first, interactive where it counts').waitFor({ timeout: 30000 });
  console.log('STARTER-BROWSER-OK ' + browserName + ' ' + browser.version());
} finally {
  await browser.close();
}
`;

/** Boot the starter's `start` script, run the three-browser matrix, then stop it. */
async function runStarterBrowserMatrix(starter: string): Promise<void> {
  const port = await reservePort();
  const server = spawn('pnpm', ['run', 'start'], {
    cwd: starter,
    env: { ...process.env, OPEN_ELEMENT_PORT: String(port), OPEN_ELEMENT_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group: the stop below must signal pnpm's node/sh
    // grandchildren (vite, cli/start) too, not just pnpm. Orphaned
    // grandchildren keep the inherited stdio pipes open, and the piped-output
    // pumps above keep this process alive — the success path never exits
    // (observed on macOS: vite + cli/start survivors on the walkthrough ports).
    detached: true,
  });
  let exited = false;
  server.addListener('exit', () => {
    exited = true;
  });
  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];
  void (async () => {
    for await (const chunk of server.stdout!) stdoutChunks.push(chunk);
  })();
  void (async () => {
    for await (const chunk of server.stderr!) stderrChunks.push(chunk);
  })();
  const stdoutText = () =>
    new TextDecoder().decode(Buffer.concat(stdoutChunks.map((c) => Buffer.from(c))));
  const stderrText = () =>
    new TextDecoder().decode(Buffer.concat(stderrChunks.map((c) => Buffer.from(c))));
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
    while (Date.now() < deadline && !exited) {
      try {
        const response = await fetch(`${baseUrl}/`);
        await response.text();
        ready = true;
        break;
      } catch {
        await new Promise((resolveWait) => setTimeout(resolveWait, 150));
      }
    }
    if (!ready) {
      throw new Error(
        `Packed starter browser host did not become ready within ${SERVER_READY_TIMEOUT_MS}ms:\n${stdoutText()}\n${stderrText()}`,
      );
    }
    const probePath = join(starter, 'pw-starter-probe.ts');
    await writeFile(probePath, PW_STARTER_PROBE_SCRIPT);
    const failures: string[] = [];
    for (const browserName of PACKED_BROWSERS) {
      const probe = await runConsumer(
        process.execPath,
        [probePath, baseUrl, browserName],
        starter,
        { timeoutMs: BROWSER_TIMEOUT_MS },
      );
      if (probe.success && probe.output.includes(`STARTER-BROWSER-OK ${browserName}`)) {
        console.log(`PASS starter / ${browserName} / pass`);
      } else {
        failures.push(`starter / ${browserName} / FAIL:\n${probe.output.slice(-2000)}`);
        console.log(`FAIL starter / ${browserName} / fail`);
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `Packed starter browser matrix failed (${failures.length}/${PACKED_BROWSERS.length} browsers):\n` +
          failures.join('\n'),
      );
    }
    console.log('Packed starter browser matrix passed (chromium+firefox+webkit).');
  } finally {
    if (!exited) {
      try {
        // Negative pid: signal the whole process group (see detached above).
        process.kill(-server.pid!, 'SIGTERM');
      } catch {
        // process group already gone
      }
    }
    await new Promise((resolveSettled) => {
      if (exited) resolveSettled(null);
      else server.addListener('exit', () => resolveSettled(null));
    });
  }
}

// The walkthrough is guarded by `import.meta.main` (the node-hosted tool
// convention, npm-manifest.ts): this module must be importable — for the
// PW_PROBE_PIN anchor test — without executing the whole packed-consumer
// walkthrough as a side effect.

/**
 * The agent round's docs origin when no explicit override is set: the
 * CANDIDATE'S OWN docs build, served locally. The round's positive assertion
 * is unchanged — the /errors page must document the failure code — but the
 * page it resolves on is the one THIS release ships, not the currently
 * deployed site (which is one release behind by construction). An explicit
 * `OPENELEMENT_AGENT_DOCS_ORIGIN` still points the round at any other origin
 * (a staged site, a mirror) without changing the assertion.
 */
const DOCS_SITE_TIMEOUT_MS = 6 * 60_000;

async function buildCandidateDocsSite(): Promise<string> {
  const dist = join(repoRoot, 'www/dist');
  const built = await new Promise<boolean>((settled) => {
    const child = spawn('pnpm', ['run', 'site:build'], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'inherit'],
      detached: false,
    });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      settled(false);
    }, DOCS_SITE_TIMEOUT_MS);
    child.addListener('exit', (code) => {
      clearTimeout(timer);
      settled(code === 0);
    });
  });
  if (!built || !existsSync(join(dist, 'errors/index.html'))) {
    throw new Error(
      'the candidate docs build did not produce www/dist/errors — the agent round needs the ' +
        '/errors page this release ships. Run `pnpm run site:build` at the repository root to see ' +
        'the failure.',
    );
  }
  return dist;
}

/** Serve one directory over 127.0.0.1 with the .html/.css/.js/.json map. */
async function serveDocsMirror(dist: string): Promise<{ server: Server; origin: string }> {
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
  };
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      const candidates = [
        join(dist, pathname),
        join(dist, pathname, 'index.html'),
        join(dist, `${pathname}.html`),
      ];
      for (const candidate of candidates) {
        if (!candidate.startsWith(dist) || !existsSync(candidate)) continue;
        try {
          const bytes = await readFile(candidate);
          const type =
            types[candidate.slice(candidate.lastIndexOf('.'))] ?? 'application/octet-stream';
          response.writeHead(200, { 'content-type': type });
          response.end(bytes);
          return;
        } catch {
          // fall through to the next candidate
        }
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
    })();
  });
  await new Promise<void>((ready) => {
    server.listen(0, '127.0.0.1', () => ready());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('the docs mirror failed to bind a loopback port');
  }
  return { server, origin: `http://127.0.0.1:${address.port}` };
}
async function main(): Promise<void> {
  // --build-only: the Windows A18-01 gate needs exactly ONE property from this
  // harness — the packed starter's client build succeeds on Windows (the
  // published consumer failed there in #1836). The dev/typecheck/test legs and
  // the server/browser/docs legs below are already qualified on ubuntu/macOS;
  // on Windows they are where this harness spent 25-90 minutes. Build-only
  // skips them and stops after the build assertions.
  const buildOnly = process.argv.includes('--build-only');
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-starter-'));
  try {
    // One shared, content-addressed cache across legs and runs: a cold-cache
    // hermetic install is this gate's slowest cell on a constrained network
    // (measured 2026-11-24: the ~60MB external tree at 75-250KB/s needs 5-20+
    // minutes per leg, and the gate runs several). Sharing keeps every property
    // the gate actually asserts — the consumer never resolves into the
    // repository and installs the six packed tarballs from their file: specs —
    // while a warm re-run costs seconds (the same shape CI caches use).
    const npmEnv = {
      NPM_CONFIG_CACHE: join(tmpdir(), 'openelement-packed-consumer-npm-cache-v1'),
    };
    // Cover the canonical retained package line (#828) with the shared tarball
    // naming helper (#793) so a new package cannot escape the smoke.
    const workspacePackages = await readPackages();
    const tarballFor = (name: string): string => {
      const pkg = workspacePackages.find((candidate) => candidate.name === name);
      if (!pkg) throw new Error(`Retained package missing from workspace graph: ${name}`);
      return join(repoRoot, tarballPath(pkg));
    };
    const tarballs = RETAINED_PACKAGE_NAMES.map(tarballFor);
    const routerTarball = tarballFor('@openelement/router');
    const elementTarball = tarballFor('@openelement/element');
    for (const tarball of tarballs) {
      if (!existsSync(tarball)) {
        throw new Error(
          `Missing packed release artifact: ${tarball} (run \`pnpm --dir tools/release run pack:dry-run\` first)`,
        );
      }
    }
    await assertPackedTarballsFresh(tarballs);

    // The npm half of the hermetic seal, mirroring the pnpm carrier written
    // into the starter below (consumerPnpmOverridesYaml). npm resolves a
    // tarball's inter-package edges (e.g. @openelement/router ->
    // @openelement/compiler@1.0.0-alpha.16) as registry specs: argv tarballs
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
          name: 'openelement-packed-starter-consumer',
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

    // The packed Create CLI runs through its real npm bin: the manifest declares
    // the bins (npm-manifest.ts CREATE_BIN), npm materializes them as
    // node_modules/.bin shims at install time, and `npm exec <bin> -- <args>`
    // resolves the local shim without touching the registry. The packed CLI is
    // node-hosted (its source is node:*-ported, shebang `#!/usr/bin/env node`)
    // and only scaffolds files: no prompts, no native bindings.
    const createBinName = Object.keys(CREATE_BIN).sort()[0];
    // --no-install: this consumer rewires the framework dependencies to this
    // checkout's tarballs before installing; the CLI's default registry install
    // would fetch published copies the rewire immediately discards.
    const create = await runConsumer(
      'npm',
      ['exec', createBinName, '--', 'starter', '--no-install'],
      tmp,
      { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
    );
    if (!create.success) throw new Error(`Packed starter generation failed:\n${create.output}`);
    // The handoff box carries the generator version that actually produced the
    // scaffold: a cached `npx`/`npm exec` run resolves whatever copy it first
    // downloaded, so this line is the only signal a stale generator leaves.
    // Compared against the packed CLI's own CREATE_VERSION on the packed
    // surface, not against a hand-written literal.
    if (!create.output.includes(`@openelement/create ${CREATE_VERSION}`)) {
      throw new Error(
        `Packed create CLI handoff box does not name its version ` +
          `(@openelement/create ${CREATE_VERSION}):\n${create.output}`,
      );
    }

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
        probes: [['/', 'Rendered before JavaScript arrives']],
      });

      // Lifecycle leg 2 — typecheck: `tsc --noEmit` through the starter's own
      // script.
      const typecheck = await runConsumer('pnpm', ['run', 'typecheck'], starter);
      if (!typecheck.success) {
        throw new Error(`Packed starter typecheck failed:\n${typecheck.output}`);
      }
      console.log(`Packed starter typecheck passed for ${PACKAGE_VERSION}.`);

      // Lifecycle leg 3 — test: the starter's own test script must run green
      // (no test files today; the leg pins the script wiring for when the
      // starter ships real tests).
      const test = await runConsumer('pnpm', ['run', 'test'], starter);
      if (!test.success) throw new Error(`Packed starter test script failed:\n${test.output}`);
      console.log('Packed starter test script passed.');
    }

    // Lifecycle leg 4 — build: the packed starter must run the real SSG build.
    const build = await runConsumer('pnpm', ['run', 'build'], starter, {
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
    const declaredHrefs = [
      ...indexHtml.matchAll(/<link rel="stylesheet" href="([^"]+)" data-oe-static-styles \/>/g),
    ].map((match) => match[1]!);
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
      throw new Error(
        'Packed starter build did not copy the public asset dist/openelement-mark.svg',
      );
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

    // Lifecycle leg 5 — start: serve the built output through the documented
    // local entry (cli/start) and assert the static route, the request-time
    // route and the API route over HTTP. Production deploys go through the
    // Nitro mount (qualified by nitro:proof and the packed serve consumer).
    // --build-only stops here: the Windows gate needs the packed build path
    // only. The marker names the version so the caller can assert what was
    // built; the server/browser/docs legs stay qualified on ubuntu/macOS.
    if (buildOnly) {
      console.log(
        `STARTER-BUILD-OK ${PACKAGE_VERSION} (build-only: server/browser/docs legs skipped)`,
      );
      return;
    }
    const serveProbes = [
      ['/', 'Rendered before JavaScript arrives'],
      ['/about', 'Static first, interactive where it counts'],
      ['/api/ping', '"pong":true'],
    ] as const;
    await exerciseServer({
      label: 'Packed starter start server',
      launch: () => ({ command: 'pnpm', args: ['run', 'start'] }),
      cwd: starter,
      probes: serveProbes,
    });
    // Lifecycle leg 6 — browser: packed three-browser matrix over cli/start.
    // #1425 root cause: the packed `@openelement/element` manifest declared
    // `sideEffects: false` while the default entry installs the compiled claim
    // executor through an import-time seam, so the consumer's own client build
    // tree-shook the install away and every island threw instead of hydrating.
    // The declaration now names both the entry and the installer
    // (tools/release/npm-manifest.ts, guarded by tools/release#pack-surface:check);
    // this leg is unconditionally required, and fails the gate on any browser.
    await runStarterBrowserMatrix(starter);
    // Lifecycle leg 7 — preview, through the router bin the starter's scripts
    // call: the starter ships a request-time route, so preview is a fail-closed
    // refusal that points at `start` (#601). A silent static-only preview would
    // be wrong, and the starter no longer offers a preview script at all.
    // Invoked through `npm exec` like the packed create bin above, so the shim
    // resolves on every host (a raw `node_modules/.bin/openelement` path has no
    // `.cmd` form on Windows).
    const preview = await runConsumer(
      'npm',
      ['exec', 'openelement', '--', 'start', '--mode=preview'],
      starter,
      { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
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

    // Lifecycle leg 8 — the agent workflow (#1617, alpha15 A8): the packed
    // starter is broken with a documented failure class, the packed build CLI's
    // #1612 envelope is parsed, the fix is derived from public artifacts alone
    // (the diagnostic's own recipe + the public error reference), and the
    // repaired app must build clean AND deliver the authored rule. The round
    // rides this gate (no new CI lane) and runs LAST: it rewrites app files.
    //
    // The closed-world assertion is re-stated immediately before the round:
    // everything the round reads is the installed app, the build's own output,
    // or the public docs origin — never this checkout. The docs lookup is the
    // round's only network input: an unreachable origin fails labelled
    // "docs origin unreachable (external)" (an availability failure, not a
    // candidate defect), while a reachable page missing the code fails as a
    // candidate defect and is never skipped.
    await assertConsumerDoesNotResolveIntoRepository(
      join(starter, 'node_modules'),
      'Packed consumer',
    );
    // The docs origin: the candidate's own docs build by default (served on
    // loopback), or the explicit env override for a staged/mirrored origin.
    const docsEnv = process.env.OPENELEMENT_AGENT_DOCS_ORIGIN;
    let docsOrigin = docsEnv;
    let docsServer: Server | undefined;
    if (docsOrigin === undefined) {
      const dist = await buildCandidateDocsSite();
      const mirror = await serveDocsMirror(dist);
      docsServer = mirror.server;
      docsOrigin = mirror.origin;
      console.log(
        `Agent-workflow docs mirror: serving the candidate's own docs build at ${docsOrigin}`,
      );
    }
    let agentRound;
    try {
      agentRound = await runAgentWorkflowRound({
        appDir: starter,
        run: (command, args, label) => {
          console.log(`Agent-workflow round: ${label}`);
          return runConsumer(command, [...args], starter, {
            timeoutMs: BUILD_TIMEOUT_MS,
            env: npmEnv,
          });
        },
        docsOrigin,
        docsWhenUnreachable: process.env.OPENELEMENT_AGENT_ROUND_OFFLINE === '1' ? 'skip' : 'fail',
      });
    } finally {
      if (docsServer !== undefined) docsServer.close();
    }
    console.log(
      `Packed agent-workflow round passed: ${agentRound.failureCode} surfaced through the ` +
        `envelope, the fix was derived from public artifacts, docs=${agentRound.docs.status}` +
        `${agentRound.docs.url === undefined ? '' : ` (${agentRound.docs.url})`}, the repaired ` +
        `build is clean and the authored rule reached ${agentRound.deliveredRule}.`,
    );
  } finally {
    await rm(tmp, { recursive: true }).catch(() => undefined);
  }
}

if (import.meta.main) await main();
