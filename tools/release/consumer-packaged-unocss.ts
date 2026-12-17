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

import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { STARTER_DEV_SERVER_PNPM_OVERRIDES } from './starter-pnpm-config.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { dirname, join } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import {
  assertConsumerDoesNotResolveIntoRepository,
  runProcess,
  BUILD_TIMEOUT_MS,
} from './consumer-packaged-process.ts';
import {
  consumerPnpmOverridesYaml,
  consumerDevPeers,
  consumerCompilerOptions,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';
import { withServer } from './consumer-packaged-server.ts';

import { devConsumptionSession, verifyUnoStyles } from './consumer-packaged-unocss-dev-session.ts';

const INSTALL_TIMEOUT_MS = 5 * 60_000;

const sources = {
  /** The application's `uno.config.ts`: ordinary UnoCSS configuration. */
  'uno.config.ts': `import { defineConfig, presetWind4 } from 'unocss';

export default defineConfig({
  presets: [presetWind4()],
  theme: {
    colors: {
      ink: 'var(--probe-ink)',
      paper: 'var(--probe-paper)',
      brand: 'var(--probe-brand)',
    },
  },
  shortcuts: [['probe-card', 'rounded-lg p-3']],
});
`,

  /**
   * The token source: plain CSS the adapter includes verbatim, plus one bare-import
   * composition, so the packed leg exercises the resolution step too.
   */
  'app/styles/tokens.css': `@import 'open-props/style';

:root {
  --probe-ink: var(--gray-12);
  --probe-paper: var(--gray-0);
  --probe-brand: var(--violet-7);
}
`,

  'openelement.config.ts': `import { defineConfig } from '@openelement/router';

export default defineConfig({
  unocss: {
    theme: ['app/styles/tokens.css'],
  },
  // The packed UI package's islands are admitted the way any consumer admits
  // them; nothing here reaches into the package's source.
  packageIslands: ['@openelement/ui'],
  head: {
    title: 'Packed UnoCSS consumer',
    description: 'The out-of-repo UnoCSS qualification app.',
  },
});
`,

  'vite.config.ts': `import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
  plugins: [openElement()],
});
`,

  /**
   * The page: a light-DOM utility the engine must compile, a declared shortcut,
   * and a shadow-root component whose utilities belong to the COMPONENT sheet.
   */
  'app/routes/index.tsx': `import { definePage } from '@openelement/router';
// The light-root component remains a real generated island in the DOM. The
// server function route owns the page root and composes generated elements by
// tag, as required by the compiler's server-component boundary.
import '../islands/packed-lab.tsx';

export function PackedPage() {
  return <packed-lab></packed-lab>;
}

export default definePage(PackedPage, { head: { title: 'Packed UnoCSS consumer' } });
`,

  // One generated element per module. Keep the card and light-root page as
  // separate compiler inputs, then let the server page compose both by tag.
  'app/islands/probe-card.tsx': `import { defineIslandConfig } from '@openelement/router';

// An island, so the build emits the client chunk that defines it; the browser
// probe verifies its upgrade and computed styles.
export const openElement = defineIslandConfig({
  tag: 'probe-card',
  hydrate: 'load',
  ssr: true,
  root: 'shadow',
  styles: ['./probe-card.css'],
});

export default function ProbeCard() {
  return (
    <div class='probe-card gap-2'>
      <span class='probe-shadow-utility p-4'>shadow utilities</span>
    </div>
  );
}
`,

  'app/islands/packed-lab.tsx': `import { defineIslandConfig } from '@openelement/router';
// Same registration path: the shadow layout is an intrinsic JSX tag here.
import '../components/probe-shadow-layout.tsx';

export const openElement = defineIslandConfig({
  tag: 'packed-lab',
  root: 'light',
  hydrate: 'load',
  ssr: true,
});

export default function PackedLab() {
  return (
    <div class='packed-lab p-6 bg-paper text-ink'>
      <h1 class='text-2xl font-semibold'>Packed UnoCSS consumer</h1>
      <p class='probe-document-utility mt-3'>document utilities</p>
      <probe-card></probe-card>
      <probe-shadow-layout></probe-shadow-layout>
      <open-button variant='primary'>packed button</open-button>
    </div>
  );
}
`,

  /**
   * The shadow layout: a `shadow` component that renders a light-root page
   * INSIDE its own shadow tree (no slot — the child is part of this component's
   * template, so the child's DOM lands in the enclosing shadow). Its shell
   * utility (`p-5` → 20px) must reach this shadow tree, and its DSD template is
   * the delivery that carries the sheets the nested light page consumes.
   */
  'app/components/probe-shadow-layout.tsx': `import { defineIslandConfig } from '@openelement/router';
// The nested page's module must load for its generated registration to exist
// (the JSX tag is intrinsic; the import is the registration path).
import './probe-nested-page.tsx';

export const openElement = defineIslandConfig({ tag: 'probe-shadow-layout', root: 'shadow' });

export default function ProbeShadowLayout() {
  return (
    <div class='probe-layout-shell p-5'>
      <probe-nested-page></probe-nested-page>
    </div>
  );
}
`,

  /**
   * The light-root page the shadow layout contains. Its utility (`p-9` → 36px)
   * and its probe class appear in NO other app source (enforced by
   * {@linkcode assertProbeTokenUniqueness}), so a computed 36px inside the
   * enclosing shadow can only come from a rule delivered there — never from a
   * rule the parent component happened to carry.
   */
  'app/components/probe-nested-page.tsx': `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'probe-nested-page', root: 'light' });

export default function ProbeNestedPage() {
  return <div class='probe-nested-utility p-9 bg-paper'>nested light page</div>;
}
`,

  'app/islands/probe-card.css': `/* Authored CSS rides the app's own import path: this sheet is bound to
   probe-card's shadow root, so its rule reaches that tree and nothing else. */
.probe-card {
  outline: 1px solid transparent;
}
`,
};

function assertProbeTokenUniqueness(files: Record<string, string>): void {
  const exclusives: ReadonlyArray<readonly [token: string, owner: string]> = [
    ['p-9', 'app/components/probe-nested-page.tsx'],
    ['probe-nested-utility', 'app/components/probe-nested-page.tsx'],
    ['p-5', 'app/components/probe-shadow-layout.tsx'],
    ['probe-layout-shell', 'app/components/probe-shadow-layout.tsx'],
  ];
  for (const [token, owner] of exclusives) {
    for (const [path, text] of Object.entries(files)) {
      if (path === owner) continue;
      if (text.includes(token)) {
        throw new Error(
          `probe token "${token}" must be unique to ${owner}, but ${path} also carries it — ` +
            'a shared rule could satisfy the shadow-layout probe without a shadow delivery',
        );
      }
    }
  }
}

async function main(): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'openelement-packed-unocss-'));
  try {
    const tarballs = await resolvePackedAppTarballs();
    const app = join(scratch, 'app');
    assertProbeTokenUniqueness(sources);
    for (const [path, content] of Object.entries(sources)) {
      const file = join(app, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }

    const specs = packedFileSpecs(tarballs);
    const fileRef = (name: string): string => {
      if (!specs[name]) throw new Error(`Missing packed UnoCSS dependency: ${name}`);
      return specs[name];
    };

    await writeFile(
      join(app, 'package.json'),
      formatJson({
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
          vite: ROOT_DEV_PINS.vite,
          typescript: ROOT_DEV_PINS.typescript,
        },
        devDependencies: consumerDevPeers,
        engines: { node: '>=24.2' },
        packageManager: 'pnpm@12.8.1',
      }),
      'utf8',
    );

    await writeFile(
      join(app, 'pnpm-workspace.yaml'),
      consumerPnpmOverridesYaml(tarballs, STARTER_DEV_SERVER_PNPM_OVERRIDES),
      'utf8',
    );
    await writeFile(
      join(app, 'tsconfig.json'),
      formatJson({
        compilerOptions: {
          ...consumerCompilerOptions,
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          types: ['@openelement/element/css-modules'],
        },
        include: ['app', 'vite.config.ts', 'openelement.config.ts', 'uno.config.ts'],
      }),
    );

    const install = await runProcess('pnpm', ['install', '--no-frozen-lockfile'], app, {
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (!install.success) throw new Error(`pnpm install failed:\n${install.output}`);
    await assertConsumerDoesNotResolveIntoRepository(
      join(app, 'node_modules'),
      'Packed UnoCSS consumer',
    );

    // ── Phase A: the first-party UI package under UnoCSS ────────────────────
    // `@openelement/ui` declares its role table as a Tailwind `@theme` source
    // (generated-manifest.json -> ./src/theme.css). An application that selects
    // UnoCSS and admits that package reaches the adapter's refusal, and the
    // refusal must be a CODE rather than a half-styled build — the claim the
    // repository's own fixture asserts in-process, here on a packed install.
    const refused = await runProcess('pnpm', ['exec', 'oe', 'build'], app, {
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
      sources['openelement.config.ts'].replace("  packageIslands: ['@openelement/ui'],\n", ''),
      'utf8',
    );
    // The page rendered the package component by tag; with the package gone the
    // tag would be an unknown element, so the page drops it too.
    await writeFile(
      join(app, 'app', 'islands', 'packed-lab.tsx'),
      sources['app/islands/packed-lab.tsx'].replace(
        "        <open-button variant='primary'>packed button</open-button>\n",
        '',
      ),
      'utf8',
    );

    // ── Phase T: the typecheck the manifest declares ─────────────────────────
    // The app defines `typecheck: tsc --noEmit` — the starter template's
    // documented surface — and a packed consumer that cannot typecheck its own
    // app against the packed declarations is broken however well it builds.
    const typecheck = await runProcess('pnpm', ['run', 'typecheck'], app, {
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (!typecheck.success) {
      throw new Error(`the packed consumer's typecheck failed:\n${typecheck.output}`);
    }
    console.log(
      'Phase T: the packed consumer typechecks (pnpm run typecheck) against the packed declarations.',
    );

    const build = await runProcess('pnpm', ['exec', 'oe', 'build'], app, {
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

    // ── Phase D: real dev consumption ────────────────────────────────────────
    // The dev server over the packed router plugin, before `oe start`: the
    // mutative leg runs on the same tree the build read, and restores every
    // file it touches byte-identically (enforced by construction — the
    // originals are written back from memory).
    const devDetail = await devConsumptionSession(app);
    console.log(`Phase D: ${devDetail}.`);

    await withServer(
      'Packed UnoCSS start server',
      'start',
      () => [],
      app,
      (baseUrl) => verifyUnoStyles(app, baseUrl, 'unocss'),
    );
    console.log(
      'Packed UnoCSS consumer: install, typecheck, build, dev consumption, start and the ' +
        'three-engine matrix (with the shadow layout) passed.',
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

await main();
