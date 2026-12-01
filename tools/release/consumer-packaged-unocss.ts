// Single-file cohesion is a deliberate trade against small-parts granularity (comply-or-explain, design-principles.md:16-19): one leg proving the packed-UnoCSS claim end to end — the engine peer loads from the APPLICATION's resolution tree, which only a tarball consumer outside the repository can demonstrate; the boundary is its cells (install, typecheck, build, dev, browser) over the six tarballs plus unocss/open-props, with both stylesheet channels observed over the wire.
/**
 * Packed-artifact UnoCSS consumer walkthrough (alpha15 Stage 4).
 *
 * WHY THIS LEG EXISTS. The UnoCSS port's whole claim is that a PACKED consumer
 * — an application outside this repository, resolving the framework and the
 * engine from tarballs and the registry — gets a working style pipeline with no
 * framework-side utility grammar. Every probe for that lived in the workspace:
 * the router's dev-server fixture is a workspace member, and a workspace probe
 * resolves the peer through the repository's own node_modules. Neither can show
 * that the peer loads from the APPLICATION's resolution tree, which is the one
 * thing "thin adapter over a real engine" means at the install boundary.
 *
 * What it qualifies, from the tarballs the release toolchain produced:
 *
 *   install    the six pack:dry-run tarballs plus `unocss` and `open-props` in a
 *              scratch app OUTSIDE the repository, installed with pnpm
 *   typecheck  the application's own `typecheck` script (tsc) against the
 *              packed declarations — the same surface the starter template
 *              ships, including the `*.css` import type the element package
 *              publishes as `@openelement/element/css-modules`
 *   build      a real SSG build: the DOCUMENT sheet (token source + engine
 *              preflights) and the COMPONENT sheet (shadow-root utilities) are
 *              emitted as content-addressed assets, and the page carries the DSD
 *              link for the component sheet
 *   dev        real dev consumption through the packed router plugin: live SSR
 *              of the whole tree, the island upgrading in a browser, BOTH
 *              stylesheet channels observable over the wire (the head-linked
 *              versioned document sheet and the DSD-declared component sheet),
 *              a `uno.config.ts` edit moving the compiled rules without a
 *              restart, a broken configuration keeping the server alive and
 *              recovering on restore, and a broken source edit surfacing as a
 *              500 (never stale success) and recovering after the revert
 *   start      the packed `oe` bin serves the built output
 *   engines    chromium, firefox and webkit measure the COMPUTED values the
 *              emitted sheets must produce: a light-DOM utility, a shadow-root
 *              utility, a SHADOW LAYOUT whose light-root page lives inside an
 *              enclosing shadow tree (its unique utility must reach that tree),
 *              the declared token roles reaching both, and the absence
 *              of a document reset the application did not ask for
 *
 * The shadow layout is the scenario the two-sheet division exists for: a
 * `shadow` layout renders a `light`-root page INSIDE its shadow tree, and
 * a document-head stylesheet can never match an element there. The nested
 * page's utility (`p-9` → 36px) appears in no other app source — the probe's
 * token-uniqueness guard enforces that at staging time — so a green measurement
 * can only come from a rule delivered into the enclosing shadow, never from a
 * rule the parent happened to carry.
 *
 * The dark half is measured too: `--no-config` is not a flag the engine has, so
 * the leg's own app always declares `uno.config.ts`. What it does NOT declare is
 * a Tailwind configuration — the application selects UnoCSS and nothing else,
 * which is the "no framework grammar, one engine" claim in its installable form.
 */

import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertPackedTarballsFresh, reservePort, runConsumer } from './consumer-packaged-shared.ts';
import { RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { consumerPnpmOverridesYaml } from './consumer-packaged-shared.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { readPackages } from '../lib/package-graph.ts';

import {
  CARD,
  CARD_CSS,
  LAB,
  NESTED_PAGE,
  PAGE,
  SHADOW_LAYOUT,
  TOKENS,
  UNO_CONFIG,
  APP_CONFIG,
  VITE_CONFIG,
} from './consumer-packaged-unocss-sources.ts';
import { PROBE } from './consumer-packaged-unocss-probe.ts';
import { PW_DEV_PROBE } from './consumer-packaged-unocss-dev-probe.ts';
import {
  assertNoRepositoryResolution,
  assertProbeTokenUniqueness,
} from './consumer-packaged-unocss-assertions.ts';
import { devConsumptionSession } from './consumer-packaged-unocss-dev-session.ts';

import {
  BROWSER_TIMEOUT_MS,
  BUILD_TIMEOUT_MS,
  INSTALL_TIMEOUT_MS,
  SERVER_READY_TIMEOUT_MS,
  repoRoot,
} from './consumer-packaged-unocss-constants.ts';

async function main(): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'openelement-packed-unocss-'));
  try {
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

    const app = join(scratch, 'app');
    await mkdir(join(app, 'app', 'components'), { recursive: true });
    await mkdir(join(app, 'app', 'routes'), { recursive: true });
    await mkdir(join(app, 'app', 'styles'), { recursive: true });

    const tarballOf = new Map(
      RETAINED_PACKAGE_NAMES.map((name, index) => [name, tarballs[index]!] as const),
    );
    const fileRef = (name: string): string => `file:${tarballOf.get(name)!}`;

    await writeFile(
      join(app, 'package.json'),
      `${JSON.stringify(
        {
          name: 'packed-unocss-consumer',
          private: true,
          type: 'module',
          scripts: {
            dev: 'vite',
            build: 'oe build',
            start: 'oe start',
            typecheck: 'tsc --noEmit',
          },
          dependencies: {
            '@openelement/element': fileRef('@openelement/element'),
            '@openelement/router': fileRef('@openelement/router'),
            '@openelement/ui': fileRef('@openelement/ui'),
            '@openelement/protocol': fileRef('@openelement/protocol'),
            // The engine resolves from THIS application's tree — the claim the
            // leg exists to test.
            unocss: '66.10.0',
            'open-props': '1.7.23',
            vite: '8.1.6',
            typescript: '6.0.3',
          },
          devDependencies: {
            '@playwright/test': '1.59.1',
            // The dev leg's peer: @hono/vite-dev-server is an OPTIONAL peer of
            // the packed router that only `vite dev` loads (build and start
            // never touch it), so the dev-exercising consumer pins it
            // explicitly — the same contract the app harnesses and the create
            // starter declare.
            '@hono/vite-dev-server': '^0.25.3',
            hono: '4.12.0',
          },
          engines: { node: '>=24.2' },
          packageManager: 'pnpm@12.8.1',
          pnpm: {
            overrides: Object.fromEntries(
              RETAINED_PACKAGE_NAMES.map((name) => [name, fileRef(name)]),
            ),
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    await writeFile(
      join(app, 'pnpm-workspace.yaml'),
      consumerPnpmOverridesYaml(
        RETAINED_PACKAGE_NAMES.map((name) => ({ name, path: tarballOf.get(name)! })),
      ),
      'utf8',
    );
    await writeFile(join(app, 'uno.config.ts'), UNO_CONFIG, 'utf8');
    await writeFile(join(app, 'openelement.config.ts'), APP_CONFIG, 'utf8');
    await writeFile(join(app, 'vite.config.ts'), VITE_CONFIG, 'utf8');
    await writeFile(
      join(app, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            // The starter template's documented typecheck surface
            // (packages/create/templates/tsconfig.json.tmpl): `*.css` imports
            // type through the element package's published
            // `@openelement/element/css-modules` declaration, and JSX
            // type-checks against the packed element types.
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            lib: ['ES2022', 'DOM', 'DOM.Iterable'],
            jsx: 'react-jsx',
            jsxImportSource: '@openelement/element',
            types: ['@openelement/element/css-modules'],
            strict: true,
            skipLibCheck: true,
            noEmit: true,
            allowImportingTsExtensions: true,
          },
          include: ['app', 'vite.config.ts', 'openelement.config.ts', 'uno.config.ts'],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    await writeFile(join(app, 'app', 'styles', 'tokens.css'), TOKENS, 'utf8');
    await writeFile(join(app, 'app', 'routes', 'index.tsx'), PAGE, 'utf8');
    await mkdir(join(app, 'app', 'islands'), { recursive: true });
    await writeFile(join(app, 'app', 'islands', 'packed-lab.tsx'), LAB, 'utf8');
    await writeFile(
      join(app, 'app', 'components', 'probe-shadow-layout.tsx'),
      SHADOW_LAYOUT,
      'utf8',
    );
    await writeFile(join(app, 'app', 'components', 'probe-nested-page.tsx'), NESTED_PAGE, 'utf8');
    await writeFile(join(app, 'app', 'islands', 'probe-card.tsx'), CARD, 'utf8');
    await writeFile(join(app, 'app', 'islands', 'probe-card.css'), CARD_CSS, 'utf8');
    await writeFile(join(app, 'pw-probe.mjs'), PROBE, 'utf8');
    await writeFile(join(app, 'pw-dev-probe.mjs'), PW_DEV_PROBE, 'utf8');

    // The shadow-layout probes are only honest when the probe tokens are
    // unique: a utility or probe class the layout shares with the nested page
    // could be satisfied by a rule the PARENT delivered, and the measurement
    // would pass without any shadow delivery. Enforce the exclusivity the
    // assertions rely on, at staging time.
    assertProbeTokenUniqueness({
      'app/uno.config.ts': UNO_CONFIG,
      'app/openelement.config.ts': APP_CONFIG,
      'app/vite.config.ts': VITE_CONFIG,
      'app/styles/tokens.css': TOKENS,
      'app/routes/index.tsx': PAGE,
      'app/islands/packed-lab.tsx': LAB,
      'app/components/probe-shadow-layout.tsx': SHADOW_LAYOUT,
      'app/components/probe-nested-page.tsx': NESTED_PAGE,
      'app/islands/probe-card.tsx': CARD,
      'app/islands/probe-card.css': CARD_CSS,
    });

    const install = await runConsumer('pnpm', ['install', '--no-frozen-lockfile'], app, {
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (!install.success) throw new Error(`pnpm install failed:\n${install.output}`);
    await assertNoRepositoryResolution(join(app, 'node_modules'));

    // ── Phase A: the first-party UI package under UnoCSS ────────────────────
    // `@openelement/ui` declares its role table as a Tailwind `@theme` source
    // (generated-manifest.json -> ./src/theme.css). An application that selects
    // UnoCSS and admits that package reaches the adapter's refusal, and the
    // refusal must be a CODE rather than a half-styled build — the claim the
    // repository's own fixture asserts in-process, here on a packed install.
    const refused = await runConsumer('pnpm', ['exec', 'oe', 'build'], app, {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    if (refused.success) {
      throw new Error(
        'the packed build admitted @openelement/ui under UnoCSS: its Tailwind `@theme` ' +
          'source must be refused by code, never shipped half-styled',
      );
    }
    // The CLI prints the coded diagnostic's message; the code itself is on the
    // error object. Assert the message the code owns (its identity) rather than
    // a stack trace.
    const refusal = "carries Tailwind's";
    if (!refused.output.includes(refusal) || !refused.output.includes('silently absent')) {
      throw new Error(
        `the packed build failed for the wrong reason:\n${refused.output.slice(0, 3000)}`,
      );
    }
    console.log(
      'Phase A: @openelement/ui under UnoCSS is refused by the theme-source diagnostic ' +
        '(OE_PRESET_UNOCSS_THEME_SOURCE_INCOMPATIBLE), never shipped half-styled.',
    );

    // ── Phase B: the port itself ────────────────────────────────────────────
    // Same application, one edit: the incompatible package leaves the island
    // set. The port proof is the app's OWN light-root page and shadow-root
    // island, its own `uno.config.ts`, and its own plain-CSS token source.
    await writeFile(
      join(app, 'openelement.config.ts'),
      APP_CONFIG.replace("  packageIslands: ['@openelement/ui'],\n", ''),
      'utf8',
    );
    // The page rendered the package component by tag; with the package gone the
    // tag would be an unknown element, so the page drops it too.
    await writeFile(
      join(app, 'app', 'islands', 'packed-lab.tsx'),
      LAB.replace("        <open-button variant='primary'>packed button</open-button>\n", ''),
      'utf8',
    );

    // ── Phase T: the typecheck the manifest declares ─────────────────────────
    // The app defines `typecheck: tsc --noEmit` — the starter template's
    // documented surface — and a packed consumer that cannot typecheck its own
    // app against the packed declarations is broken however well it builds.
    const typecheck = await runConsumer('pnpm', ['run', 'typecheck'], app, {
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (!typecheck.success) {
      throw new Error(`the packed consumer's typecheck failed:\n${typecheck.output}`);
    }
    console.log(
      'Phase T: the packed consumer typechecks (pnpm run typecheck) against the packed declarations.',
    );

    const build = await runConsumer('pnpm', ['exec', 'oe', 'build'], app, {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    if (!build.success) throw new Error(`packed build failed:\n${build.output}`);

    const html = await readFile(join(app, 'dist', 'index.html'), 'utf8');
    if (!html.includes('probe-card')) throw new Error('the built page carries no probe-card');
    if (!html.includes('data-oe-static-styles')) {
      throw new Error('the built DSD declares no component sheet link');
    }
    // The shadow layout, statically: the light-root page's markup must sit
    // INSIDE the layout's DSD template — the enclosing-shadow fact the engine
    // probe measures. A page rendered as a light child of the document would
    // make every shadow-layout assertion below vacuous.
    const layoutStart = html.indexOf('<probe-shadow-layout');
    if (layoutStart === -1) throw new Error('the built page carries no probe-shadow-layout');
    const layoutEnd = html.indexOf('</probe-shadow-layout>', layoutStart);
    const layoutHtml =
      layoutEnd === -1
        ? html.slice(layoutStart, layoutStart + 8000)
        : html.slice(layoutStart, layoutEnd);
    if (!layoutHtml.includes('<template shadowrootmode="open"')) {
      throw new Error(`the shadow layout rendered no DSD template:\n${layoutHtml.slice(0, 1600)}`);
    }
    if (!layoutHtml.includes('probe-nested-page') || !layoutHtml.includes('probe-nested-utility')) {
      throw new Error(
        `the light-root page did not render inside the enclosing shadow template:\n${layoutHtml.slice(0, 4000)}`,
      );
    }

    // The engine probes run against the packed `oe start`, on every engine.
    const installBrowsers = await runConsumer(
      'pnpm',
      ['exec', 'playwright', 'install', '--with-deps', 'chromium', 'firefox', 'webkit'],
      app,
      { timeoutMs: INSTALL_TIMEOUT_MS },
    );
    if (!installBrowsers.success) {
      // A machine that already carries the engines needs no download; only a
      // real absence is a blocker.
      const list = await runConsumer('pnpm', ['exec', 'playwright', '--version'], app, {
        timeoutMs: 60_000,
      });
      if (!list.success) throw new Error(`playwright unavailable in the consumer:\n${list.output}`);
    }

    // ── Phase D: real dev consumption ────────────────────────────────────────
    // The dev server over the packed router plugin, before `oe start`: the
    // mutative leg runs on the same tree the build read, and restores every
    // file it touches byte-identically (enforced by construction — the
    // originals are written back from memory).
    const devDetail = await devConsumptionSession(app);
    console.log(`Phase D: ${devDetail}.`);

    const port = await reservePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const server = spawn('pnpm', ['start'], {
      cwd: app,
      env: { ...process.env, OPEN_ELEMENT_PORT: String(port), OPEN_ELEMENT_HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group: the stop below must reach pnpm's node/sh
      // grandchildren too, or they keep the stdio pipes open and this process
      // never exits.
      detached: true,
    });
    let exited = false;
    server.addListener('exit', () => {
      exited = true;
    });
    const chunks: Uint8Array[] = [];
    void (async () => {
      for await (const chunk of server.stdout!) chunks.push(chunk as Uint8Array);
    })();
    void (async () => {
      for await (const chunk of server.stderr!) chunks.push(chunk as Uint8Array);
    })();
    const serverOutput = () =>
      new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    try {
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
        throw new Error(`the packed start server never answered:\n${serverOutput()}`);
      }

      const engineFailures: string[] = [];
      for (const engine of ['chromium', 'firefox', 'webkit']) {
        const probe = await runConsumer('node', ['pw-probe.mjs', baseUrl, engine], app, {
          timeoutMs: BROWSER_TIMEOUT_MS,
        });
        if (!probe.success) {
          engineFailures.push(`${engine}:\n${probe.output.slice(0, 4000)}`);
        } else {
          for (const line of probe.output.split('\n')) {
            if (line.includes('PASS packed UnoCSS consumer')) console.log(line.trim());
          }
        }
      }
      if (engineFailures.length > 0) {
        throw new Error(
          `the packed UnoCSS engine matrix failed on ${engineFailures.length}/3 engines:\n` +
            engineFailures.join('\n'),
        );
      }
    } finally {
      if (!exited) {
        try {
          process.kill(-server.pid!, 'SIGTERM');
        } catch {
          server.kill('SIGTERM');
        }
      }
      await new Promise((resolveStop) => setTimeout(resolveStop, 500));
    }
    console.log(
      'Packed UnoCSS consumer: install, typecheck, build, dev consumption, start and the ' +
        'three-engine matrix (with the shadow layout) passed.',
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

await main();
