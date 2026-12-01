/**
 * @openelement/router — the synthesized UnoCSS application root the style
 * adapter suites drive (Alpha18 fixtures-reducibility S4).
 *
 * The retired `tests/fixtures/router-unocss-probe` workspace package used to be
 * the app root these suites resolved the engine, the token source and the dev
 * server from. The install-boundary proof of the packed surface now lives in
 * `tools/release/consumer-packaged-unocss.ts` (it installs `unocss` and
 * `open-props` from the registry, outside the repository, and reads the
 * computed styles in three engines); what the unit suites still need is a root
 * with the SAME resolution shape, so they keep every assertion without a
 * tracked fixture tree:
 *
 *   - an application tree the build/dev server can render (a light page, a
 *     shadow island, authored CSS, a token source);
 *   - the application's own `uno.config.ts`, loaded by the official
 *     `@unocss/config` loader the way a consumer's is;
 *   - a `node_modules` whose links point at the engine install the adapter
 *     resolves from the APPLICATION root (`unocss`, plus `open-props` for the
 *     declared token source), at the workspace packages an app's modules import
 *     (`@openelement/router`, `@openelement/element`) and at the package a
 *     declared theme source may name (`@openelement/ui`). Real paths are
 *     linked, the way pnpm links a workspace install.
 *
 * The root is created under the OS temp directory and removed by the suite's
 * `afterAll`. By default the root is spelled through the temp directory's REAL
 * path: the dev authored-style channel keys its registrations by the path as
 * given, and a macOS `/var` -> `/private/var` spelling (which the retired
 * in-repo fixture never carried) leaves that channel's lookup cold. The ONE
 * suite that pins the symlink-spelling path identity on purpose (the
 * `uno.config.ts` watcher row) asks for `tempDir: tmpdir()` explicitly.
 *
 * The payloads are the retired fixture's files verbatim: same markup, same
 * class tokens, same token source, so the suites' assertions are unchanged.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** The router package (this file lives in its `__tests__` directory). */
const ROUTER_PACKAGE_DIR = join(import.meta.dirname!, '..');
/** The repository root (the workspace packages are linked from here). */
const REPO_ROOT = join(ROUTER_PACKAGE_DIR, '..', '..');

/** Options for {@link createUnocssTestApp}. */
export interface UnocssTestAppOptions {
  /**
   * Directory to create the root in. Defaults to the REAL OS temp directory
   * (see the module note); pass `tmpdir()` for a symlink-spelled root.
   */
  readonly tempDir?: string;
}

/** One synthesized application root. */
export interface UnocssTestApp {
  /** Absolute path of the application root. */
  readonly root: string;
  /** The application's declared token source (the `unocss.theme` entry). */
  readonly theme: readonly string[];
  /** Remove the root and everything the suite wrote into it. */
  readonly cleanup: () => void;
}

/**
 * The application's `uno.config.ts`: ordinary UnoCSS configuration with
 * `presetWind4` (the `tailwind4` dialect the compiled candidates are written
 * in) and the role -> variable map the components name. Kept byte-identical to
 * the retired fixture's file.
 */
const UNO_CONFIG = `import { defineConfig, presetWind4 } from 'unocss';

export default defineConfig({
  presets: [presetWind4()],
  theme: {
    colors: {
      background: 'var(--color-background)',
      foreground: 'var(--color-foreground)',
      primary: 'var(--color-primary)',
      'primary-foreground': 'var(--color-primary-foreground)',
      border: 'var(--color-border)',
      muted: 'var(--color-muted)',
      ring: 'var(--color-ring)',
      destructive: 'var(--color-destructive)',
    },
  },
});
`;

/** The application declaration: the UnoCSS engine and its token sources. */
const OPEN_ELEMENT_CONFIG = `import { defineConfig } from '@openelement/router';

export default defineConfig({
  unocss: {
    theme: ['app/styles/tokens.css'],
  },
  head: {
    title: 'openElement × UnoCSS probe',
    description:
      'The UnoCSS engine probe: real engine, independent token source, shadow + document delivery.',
  },
});
`;

/**
 * The token source: Open Props (a design-token package with no relationship to
 * any utility generator) plus the small role table this app's components name.
 */
const TOKENS_CSS = `@import 'open-props/style';

:root {
  --color-background: var(--gray-1);
  --color-foreground: var(--gray-12);
  --color-card: var(--gray-0);

  --color-primary: var(--violet-7);
  --color-primary-foreground: var(--gray-0);

  --color-muted: var(--gray-3);
  --color-border: var(--gray-5);
  --color-ring: var(--violet-8);
  --color-destructive: var(--red-7);
}

/* A relative asset reference beside the token file: the generated sheet is
   delivered from elsewhere, so the reference must keep resolving against THIS
   file's directory (the provider rebases it onto the sheet's compile base). */
:root {
  --probe-swatch: url('./probe-swatch.svg');
}
`;

/** The token source's referenced asset (`image/svg+xml` bytes over HTTP). */
const PROBE_SWATCH_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8">' +
  '<rect width="8" height="8" fill="currentColor"/></svg>\n';

/** The light page's irreducible authored rules (delivered unscoped). */
const PROBE_PAGE_CSS = `.probe-page {
  display: block;
  min-height: 100vh;
  background: var(--color-background);
}

.host-panel :is(h1, p) {
  max-width: 60ch;
}
`;

/** The shadow component's irreducible authored rules. */
const PROBE_SHADOW_CSS = `:host {
  display: inline-block;
}

.card {
  border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-card) 86%, transparent);
}

.probe-marker {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-primary);
}
`;

/**
 * The light-root page: its class tokens are document-DOM candidates, so the
 * document sheet compiles them; the sidecar declares the authored sheet.
 */
const PROBE_PAGE_TSX = `import { defineIslandConfig, definePage } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'probe-unocss-page',
  root: 'light',
  styles: ['../components/probe-page.css'],
});

export function ProbeUnocssPage() {
  return (
    <main class="probe-page host-panel mx-auto max-w-[42rem] px-6 py-10 font-sans text-foreground">
      <h1 class="m-0 text-xl font-semibold tracking-tight">openElement × UnoCSS</h1>
      <p class="mt-3 text-sm leading-relaxed text-muted">
        The document sheet is compiled by the application&rsquo;s own UnoCSS configuration from
        this page&rsquo;s admitted class tokens and the declared token source.
      </p>
      <probe-unocss-card></probe-unocss-card>
    </main>
  );
}

export default definePage(ProbeUnocssPage, {
  head: {
    title: 'openElement × UnoCSS probe',
    description:
      'The UnoCSS engine probe: real engine, independent token source, shadow + document delivery.',
    canonical: 'https://fixture.example.test/',
  },
});
`;

/**
 * The shadow-root island: its control surface is authored as `tailwind4`
 * dialect utilities on the markup, compiled into the component sheet and
 * declared beside the authored `styles` asset.
 */
const PROBE_CARD_TSX = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  hydrate: 'load',
  ssr: true,
  root: 'shadow',
  styles: ['./probe-shadow-card.css'],
});

export default function ProbeUnocssCard() {
  return (
    <article class="card inline-flex items-center gap-2 rounded-lg bg-primary/14 px-3 py-2 text-foreground font-semibold">
      <span class="probe-marker size-4">◆</span>
      <span>The shadow control compiles through UnoCSS.</span>
    </article>
  );
}
`;

/** The synthesized app: every file the app root carries, by relative path. */
const APP_FILES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify(
    { name: 'openelement-unocss-test-app', private: true, type: 'module' },
    null,
    2,
  )}\n`,
  'uno.config.ts': UNO_CONFIG,
  'openelement.config.ts': OPEN_ELEMENT_CONFIG,
  'app/styles/tokens.css': TOKENS_CSS,
  'app/styles/probe-swatch.svg': PROBE_SWATCH_SVG,
  'app/components/probe-page.css': PROBE_PAGE_CSS,
  'app/islands/probe-shadow-card.css': PROBE_SHADOW_CSS,
  'app/islands/probe-unocss-card.tsx': PROBE_CARD_TSX,
  'app/routes/index.tsx': PROBE_PAGE_TSX,
};

/** The package directory an entry resolves into (the one that owns it). */
function packageDirectory(requireFrom: NodeRequire, specifier: string): string {
  let directory = dirname(requireFrom.resolve(specifier));
  for (let depth = 0; depth < 8; depth += 1) {
    try {
      requireFrom.resolve(`${join(directory, 'package.json')}`);
      return realpathSync(directory);
    } catch {
      directory = dirname(directory);
    }
  }
  throw new Error(`could not locate the package directory for ${specifier}`);
}

/** Link `target` under `nodeModules/<name>`, creating the scope directory. */
function linkPackage(nodeModules: string, name: string, target: string): void {
  const link = join(nodeModules, name);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link, 'dir');
}

/**
 * Create a synthesized UnoCSS application root under the OS temp directory.
 *
 * The engine and token packages are linked from the router package's own
 * install (the peer `unocss` and the test-only `open-props` it resolves for
 * these suites); the workspace packages are linked from their source
 * directories so the app's modules import the real source under test.
 */
export function createUnocssTestApp(options: UnocssTestAppOptions = {}): UnocssTestApp {
  const root = mkdtempSync(
    join(realpathSync(options.tempDir ?? tmpdir()), 'openelement-unocss-app-'),
  );
  try {
    for (const [relativePath, content] of Object.entries(APP_FILES)) {
      const file = join(root, relativePath);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content, 'utf8');
    }
    const nodeModules = join(root, 'node_modules');
    const requireFromRouter = createRequire(join(ROUTER_PACKAGE_DIR, 'package.json'));
    const links: Array<readonly [string, string]> = [
      ['unocss', packageDirectory(requireFromRouter, 'unocss')],
      ['open-props', packageDirectory(requireFromRouter, 'open-props/style')],
      ['hono', packageDirectory(requireFromRouter, 'hono')],
      ['vite', packageDirectory(requireFromRouter, 'vite')],
      ['@openelement/router', ROUTER_PACKAGE_DIR],
      ['@openelement/element', join(REPO_ROOT, 'packages', 'element')],
      ['@openelement/ui', join(REPO_ROOT, 'packages', 'ui')],
    ];
    for (const [name, target] of links) linkPackage(nodeModules, name, target);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    root,
    theme: ['app/styles/tokens.css'],
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
