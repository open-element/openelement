import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { createInstallCommand } from '../src/install-command.ts';
import {
  assertUnifiedProductVersions,
  buildTemplates,
  resolveVersions,
  TEMPLATE_FILES,
} from '../src/template-builder.ts';
import { CREATE_VERSION, OROS_STARTER_VERSION, TAILWIND_STARTER_PIN } from '../src/version.ts';
import { assertNodeManifests, packageDir, runCreateOk } from './cli-fixture.ts';

function readTemplate(path: string): string {
  const logicalPath = join(packageDir, 'templates', path);
  // Pack-safe source payloads add .tmpl, while callers intentionally keep the
  // generated project's logical .ts/.tsx names.
  const payloadPath = `${logicalPath}.tmpl`;
  return readFileSync(existsSync(payloadPath) ? payloadPath : logicalPath, 'utf8');
}

test('starter exposes only product dependencies and the standard lifecycle', () => {
  const manifest = JSON.parse(readTemplate('package.json.tmpl'));
  // B5 (ADR-0161): the import map collapsed into plain npm dependencies.
  // Subpaths (jsx-runtime, /vite, /html, ...) resolve through the
  // published packages' own exports maps — they are never separate pins.
  // The app declares only the two framework packages as direct runtime dependencies.
  expect(Object.keys(manifest.dependencies).sort()).toEqual([
    '@openelement/element',
    '@openelement/router',
  ]);
  // Manager-neutral (alpha.15): the Vite tree is a direct devDependency pin
  // (aligned with the router's own), formatting/linting are the two tools the
  // scripts name, and no `catalog:` / `vite-plus` / `vp` specifier is left for
  // a non-pnpm manager to reject. Dev-side packages: the Vite pin, the
  // Tailwind-ON single default pins (#1524 form restored as the ONE scaffold),
  // the two toolchain tools, the type-check pin, and
  // the Node type surface the generated tsconfig's `types` list names.
  // No browser-automation dependency ships: the starter has no Playwright
  // surface (owner ruling 2026-10-09).
  expect(Object.keys(manifest.devDependencies).sort()).toEqual([
    '@tailwindcss/vite',
    '@types/node',
    'oxfmt',
    'oxlint',
    'tailwindcss',
    'typescript',
    'vite',
  ]);
  // The @types/node pin is the repo's own (asserted against the root manifest
  // in the pin-alignment test below): the generated tsconfig resolves "node"
  // from it, so a floating or absent pin is a TS2591 the user meets first.
  expect(/^\d+\.\d+\.\d+$/.test(manifest.devDependencies['@types/node'])).toBeTruthy();
  expect(manifest.devDependencies['vite-plus']).toEqual(undefined);
  expect(manifest.devDependencies['vite']).toEqual('8.1.7');
  expect(Object.keys(manifest.scripts).sort()).toEqual([
    'build',
    'dev',
    'fmt',
    'lint',
    'start',
    'test',
    'typecheck',
  ]);
  // The starter scripts run the router CLI's short `oe` bin (the same entry is
  // installed as `openelement`; the scripts use the short spelling the handoff
  // teaches) and the two formatter/linter tools directly — never a wrapper CLI.
  expect(manifest.scripts.dev).toEqual('oe dev');
  expect(manifest.scripts.fmt).toEqual('oxfmt');
  expect(manifest.scripts.lint).toEqual('oxlint');
  // No manager is pinned: without a `packageManager` field the project
  // installs under whichever manager runs first (`vp install` then follows
  // the lockfile that install wrote).
  expect('packageManager' in manifest).toBeFalsy();
  expect(manifest.scripts.typecheck).toEqual('tsc --noEmit');
  // The built-in runner discovers the shipped tests/ping.test.ts.
  expect(manifest.scripts.test).toEqual('node --experimental-strip-types --test');
  // Lifecycle scripts run the router's bin by NAME: npm materializes the
  // shim from the packed router manifest at install time, so the scripts
  // never name an installed-tree path (#1633). One entry, two bins.
  expect(manifest.scripts.build).toEqual('oe build');
  expect(manifest.scripts.start).toEqual('oe start');
  expect(manifest.scripts.preview).toEqual(undefined);
  for (const command of Object.values(manifest.scripts)) {
    expect(
      command.includes('node_modules'),
      `starter script must not name an installed-tree path: ${command}`,
    ).toBeFalsy();
  }
  expect(manifest.engines).toEqual({ node: '>=22.12' });
  expect(JSON.stringify(manifest).includes('@openelement/core')).toBeFalsy();
  expect(JSON.stringify(manifest).includes('@openelement/app')).toBeFalsy();
  expect(JSON.stringify(manifest).includes('@openelement/signal')).toBeFalsy();
  // The type-check surface is the generated tsconfig: JSX authoring through
  // the element import source, whole-app/ coverage (#679).
  const tsconfig = JSON.parse(readTemplate('tsconfig.json.tmpl'));
  expect(tsconfig.compilerOptions.jsx).toEqual('react-jsx');
  expect(tsconfig.compilerOptions.jsxImportSource).toEqual('@openelement/element');
  expect(tsconfig.compilerOptions.noEmit).toEqual(true);
  expect(tsconfig.include).toEqual(['app', 'tests', 'vite.config.ts']);
  // TPL-01: the `types` allowlist names BOTH the CSS-module surface and node.
  // Without "node" a generated starter fails `tsc --noEmit` with TS2591 on its
  // first `process`/`Buffer`/timer reference; the fix is the entry, never an
  // `exclude` that drops whole authoring directories (app/components) from the
  // type-check surface.
  expect(tsconfig.compilerOptions.types).toEqual(['vite/client', 'node']);
  expect('exclude' in tsconfig).toBeFalsy();
});

// ── The two alpha.15 guards ─────────────────────────────────────────────
// Both are structural (no behavior is executed), both run over the REAL
// tree, and both ship their own negative case so a green run means "clean",
// never "the check stopped looking".

const repoRoot = join(packageDir, '..', '..');
const routerDir = join(repoRoot, 'packages', 'router');
const executable = join(packageDir, 'src', 'cli.ts');
const tscBin = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const buildSmokeAvailable =
  process.platform !== 'win32' &&
  existsSync(tscBin) &&
  existsSync(join(repoRoot, 'node_modules', 'vite')) &&
  existsSync(join(routerDir, 'node_modules', 'tailwindcss')) &&
  existsSync(join(routerDir, 'node_modules', '@tailwindcss', 'vite')) &&
  existsSync(join(packageDir, 'node_modules', '@types', 'node'));

/** The dependency blocks a published manifest can declare a package in. */
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

/**
 * Does this manifest declare `vite-plus` in any dependency block? The repo
 * root's own devDependencies are the ONE allowed home (vite-plus is the
 * repository's development toolchain) and are deliberately not scanned.
 */
function declaresVitePlus(manifest: Record<string, unknown>): boolean {
  return DEPENDENCY_FIELDS.some((field) => {
    const block = manifest[field];
    return typeof block === 'object' && block !== null && Object.hasOwn(block, 'vite-plus');
  });
}

/** Every workspace manifest a release can publish: packages/* and tools/*. */
function publishedManifests(): Array<{ path: string; manifest: Record<string, unknown> }> {
  const found: Array<{ path: string; manifest: Record<string, unknown> }> = [];
  for (const group of ['packages', 'tools']) {
    const base = join(repoRoot, group);
    for (const entry of readdirSync(base)) {
      const manifestPath = join(base, entry, 'package.json');
      if (!existsSync(manifestPath)) continue;
      found.push({
        path: `${group}/${entry}/package.json`,
        manifest: JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>,
      });
    }
  }
  return found;
}

/** Every raw template payload on disk (not just the ones TEMPLATE_FILES maps). */
function templatePayloadFiles(): Record<string, string> {
  const base = join(packageDir, 'templates');
  const files: Record<string, string> = {};
  for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const absolute = join(entry.parentPath, entry.name);
    files[absolute.slice(base.length + 1)] = readFileSync(absolute, 'utf8');
  }
  return files;
}

/**
 * The manager-specific markers a consumer-visible template file must not
 * carry: the pnpm-only `catalog:` protocol, any `vite-plus` reference (the
 * repo's own toolchain, never the consumer's), and a `vp` command in any
 * package.json script. Prose may still explain `vp` (the README documents who
 * reads a `packageManager` field) — a SCRIPT may not run it.
 */
function templateNeutralityViolations(files: Record<string, string>): string[] {
  const violations: string[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (content.includes('catalog:')) {
      violations.push(`${path}: carries a pnpm-only \`catalog:\` specifier`);
    }
    if (content.includes('vite-plus')) {
      violations.push(`${path}: references vite-plus (a repo-only dev toolchain)`);
    }
  }
  const manifestSource = files['package.json'];
  if (manifestSource !== undefined) {
    let scripts: Record<string, string> = {};
    try {
      scripts = (JSON.parse(manifestSource) as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      violations.push('package.json: unparseable, so its scripts cannot be checked');
    }
    for (const [name, command] of Object.entries(scripts)) {
      if (/(^|[\s&|;])vp([\s&|;]|$)/.test(command)) {
        violations.push(`package.json: script "${name}" runs vp (${command})`);
      }
    }
  }
  return violations;
}

test('guard: no published package declares vite-plus', () => {
  const manifests = publishedManifests();
  // A real walk, not an empty list that trivially passes: every publishable
  // package group is present.
  const paths = manifests.map((m) => m.path).sort();
  for (const required of [
    'packages/compiler/package.json',
    'packages/create/package.json',
    'packages/element/package.json',
    'packages/protocol/package.json',
    'packages/router/package.json',
  ]) {
    expect(paths, `the walk must include ${required}`).toContain(required);
  }
  const offenders = manifests.filter((m) => declaresVitePlus(m.manifest)).map((m) => m.path);
  expect(
    offenders,
    "vite-plus is the OpenElement repository's own development toolchain and is " +
      'publishable nowhere: it must not appear in any packaged manifest. ' +
      "The repository root's devDependencies are the one allowed home.",
  ).toEqual([]);
  // Negative half: the detector flags each dependency block a pack could ship,
  // so the green run above cannot be a detector that never fires.
  for (const field of DEPENDENCY_FIELDS) {
    expect(
      declaresVitePlus({ [field]: { 'vite-plus': '1.0.0' } }),
      `${field} must be scanned`,
    ).toBe(true);
  }
  expect(declaresVitePlus({ dependencies: { vite: '8.0.16' } })).toBe(false);
  expect(declaresVitePlus({})).toBe(false);
});

test('guard: the template carries no catalog:, no vite-plus, and no vp script', async () => {
  const generated = await buildTemplates(resolveVersions(), 'sample-app');
  const payloads = templatePayloadFiles();
  // Both surfaces: the raw payloads (every file the tarball ships) AND the
  // generated project (after token substitution), because a payload could be
  // clean while a substituted value is not, or a stray file could ship
  // without ever reaching TEMPLATE_FILES.
  expect(templateNeutralityViolations(payloads)).toEqual([]);
  expect(templateNeutralityViolations(generated)).toEqual([]);
  expect(Object.keys(payloads).length).toBeGreaterThanOrEqual(TEMPLATE_FILES.length);
  // Negative half: each marker shape fires, and the `vp` rule stays scoped to
  // scripts (prose may discuss the Vite+ CLI, as the README's packageManager
  // note does).
  expect(
    templateNeutralityViolations({
      'package.json': JSON.stringify({ devDependencies: { 'vite-plus': 'catalog:' } }),
    }).length,
  ).toEqual(2);
  expect(
    templateNeutralityViolations({
      'package.json': JSON.stringify({ scripts: { dev: 'vp dev' } }),
    }),
  ).toEqual(['package.json: script "dev" runs vp (vp dev)']);
  expect(
    templateNeutralityViolations({ 'README.md': '`vp install` follows the lockfile.' }),
  ).toEqual([]);
});

test('the showcase template is the one scaffold, Tailwind-ON (#1530 + owner single-default ruling): static-first surfaces, two islands', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  const expectedTargets = [
    '.gitignore',
    '.node-version',
    'AGENTS.md',
    'README.md',
    'app/head.tsx',
    'app/components/live-timer.tsx',
    'app/components/my-counter.css',
    'app/components/my-counter.tsx',
    'app/components/site-shell.tsx',
    'app/routes/404.tsx',
    'app/routes/about.tsx',
    'app/routes/api/ping.ts',
    'app/routes/index.tsx',
    'app/styles/theme.css',
    'package.json',
    'public/openelement-mark.svg',
    'tests/ping.test.ts',
    'tsconfig.json',
    'vite.config.ts',
  ].sort();
  expect(Object.keys(templates)).toEqual(expectedTargets);
  // Tailwind-ON is the single default (#1524 restored as the ONE form, owner
  // ruling 2026-10-08): exact build-time pins in devDependencies, the @theme
  // role sheet on disk, and the preset wiring in the vite config.
  const manifest = JSON.parse(
    templates['package.json'].replace(/\$\{v\.[a-z]+\}/g, CREATE_VERSION),
  ) as { devDependencies: Record<string, string> };
  expect(manifest.devDependencies['@tailwindcss/vite']).toEqual('4.3.3');
  expect(manifest.devDependencies.tailwindcss).toEqual('4.3.3');
  expect(templates['app/styles/theme.css']).toContain('@theme');
  expect(templates['vite.config.ts']).toContain('tailwind: { theme: ["app/styles/theme.css"] }');
  expect(templates['vite.config.ts']).toContain('head: {');
  expect(templates).not.toHaveProperty('pnpm-workspace.yaml');
  expect(manifest).not.toHaveProperty('overrides');
  expect(manifest).not.toHaveProperty('resolutions');
  const home = templates['app/routes/index.tsx'];
  expect(home).toContain('Edit <code class="font-mono text-brand">app/routes/index.tsx</code>');
  expect(home).toContain('import MyCounter from "../components/my-counter";');
  expect(home).toContain('import LiveTimer from "../components/live-timer";');
  expect(home).toContain('<MyCounter />');
  expect(home).toContain('<LiveTimer hydrate="only" />');
  expect(home).toContain('<noscript>Enable JavaScript to start the timer.</noscript>');
  expect(home).toContain('id="counter-label"');
  expect(home).toContain('aria-labelledby="counter-label"');
  expect(home).toContain('role="group"');
  expect(home).not.toMatch(/<(?:my-counter|live-timer)[\s>]/);
  const about = templates['app/routes/about.tsx'];
  expect(about).not.toMatch(/<(?:my-counter|live-timer)\b/);
  // The API route returns Response.json (WinterCG-shaped handler).
  expect(templates['app/routes/api/ping.ts']).toContain('Response.json');
  expect(templates['app/routes/api/ping.ts']).toContain('route: "/api/ping"');
});

test('the starter manifest consumes the version-pin constants (S2-12)', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  const manifest = JSON.parse(templates['package.json']!) as {
    devDependencies: Record<string, string>;
  };
  // The generated manifest carries the constants' values, so a bump to
  // version.ts reaches the scaffold without a second edit here.
  expect(manifest.devDependencies['@tailwindcss/vite']).toEqual(TAILWIND_STARTER_PIN);
  expect(manifest.devDependencies.tailwindcss).toEqual(TAILWIND_STARTER_PIN);
  // Consumption form, not just value equality: the RAW payload must still
  // spell the token. A literal pin would satisfy the assertions above while
  // silently drifting from the constant on the next bump.
  const rawTemplate = readTemplate('package.json.tmpl');
  expect(rawTemplate).toContain('${v.tailwind}');
});

test('the showcase starter uses Beta 4 authoring conventions and no retired APIs', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  const source = Object.values(templates).join('\n');
  for (const retired of [
    'definePage(',
    'defineIslandConfig(',
    'openPipeline(',
    '@openelement/compiler',
    'app/islands',
    'export const openElement',
    'globalThis.',
    'querySelector',
    'defineElement(',
  ]) {
    expect(source, `starter must not contain ${retired}`).not.toContain(retired);
  }
  expect(templates['app/routes/index.tsx']).toContain('export default function HomePage');
  expect(templates['app/routes/index.tsx']).toContain('export const head =');
  expect(templates['app/head.tsx']).toContain('export default [{ meta');
  expect(templates['app/components/site-shell.tsx']).toContain('export default function SiteShell');
  expect(templates['vite.config.ts']).toContain('openElement({');
  for (const path of ['README.md', 'AGENTS.md']) {
    const doc = templates[path]!;
    expect(doc, path).toContain('zero-config');
    expect(doc, path).toContain('hydrate=');
    expect(doc, path).toContain('oe explain');
    expect(doc, path).toContain('oe doctor');
    expect(doc, path).toContain('shadowrootmode="open"');
    expect(doc, path).toContain('no sidecar');
    expect(doc, path).toContain('globalThis');
    expect(doc, path).not.toContain('export const openElement');
    expect(doc, path).not.toContain('openElement sidecar');
  }
});

const starterPages = {
  'app/routes/index.tsx': 'HomePage',
  'app/routes/about.tsx': 'AboutPage',
  'app/routes/404.tsx': 'NotFoundPage',
};

test('each starter page declares its own server function and projects one heading into the shared shell', () => {
  for (const [path, name] of Object.entries(starterPages)) {
    const page = readTemplate(path);
    expect(page, path).toContain(`export default function ${name}()`);
    expect(page, path).toContain('export const head');
    expect(page, path).toContain('import SiteShell from "../components/site-shell";');
    expect(page, path).toContain('<SiteShell currentPath=');
    expect(page.includes('export const render = "dynamic"'), path).toBe(name === 'NotFoundPage');
    expect(page, path).not.toContain('import ' + name);
    expect(page, path).not.toMatch(/@element\(|defineElement|registerSignal/);
    expect(page, path).toContain('class="page-content"');
    expect(page.match(/<h1[\s>]/g), path).toHaveLength(1);
    expect(page, path).not.toMatch(/<header|<footer|site-head|site-foot/);
    expect(page, path).not.toMatch(
      /compiledStyle|static override styles|\.css"|from ["'][^"']*\.css["']/,
    );
  }
  expect(readTemplate('gitignore.tmpl')).toContain('dist/');
});

test('the starter counter is a Light DOM island with ref focus and native disabled Reset, and the timer runs in an effect', () => {
  const counter = readTemplate('app/components/my-counter.tsx');
  const timer = readTemplate('app/components/live-timer.tsx');
  for (const island of [counter, timer]) {
    expect(island).not.toContain('export const openElement');
    expect(island).not.toContain('defineElement');
    expect(island).not.toContain('globalThis.');
    expect(island).not.toContain('querySelector');
    expect(island).not.toContain('shadowrootmode');
    expect(island).not.toMatch(/root:\s*["']shadow/);
    expect(island).not.toMatch(/@element\(|extends OpenElement|static override styles|data-signal/);
  }
  expect(counter).toContain('import { ref, signal } from "@openelement/element";');
  expect(counter).toContain('import "./my-counter.css";');
  expect(counter).toContain('const count = signal(0)');
  expect(counter).toContain('const incBtn = ref<HTMLButtonElement>()');
  expect(counter).toContain('ref={incBtn}');
  expect(counter).toContain('disabled={count.value === 0}');
  expect(counter).toContain('incBtn.current?.focus()');
  expect(counter).toContain('onClick={() => count.value--}');
  expect(counter).toContain('onClick={() => count.value++}');
  expect(counter).toContain('{count.value}');
  expect(counter).toContain('aria-label="Decrease count"');
  expect(counter).toContain('aria-label="Increase count"');
  expect(counter).toContain('−');
  expect(counter).not.toContain('Decrease count (-)');
  expect(counter).not.toContain('Increase count (+)');
  expect(counter).not.toContain('id="increment"');

  expect(timer).toContain('function LiveTimer()');
  expect(timer).toContain('import { effect, signal } from "@openelement/element";');
  expect(timer).toContain('const elapsed = signal(');
  expect(timer).toContain('effect(() => {');
  expect(timer).toContain('const id = setInterval(() => {');
  expect(timer).toContain('performance.now()');
  expect(timer).toContain('return () => clearInterval(id);');
  expect(timer).toContain('const paused = signal(false)');
  expect(timer).toContain('paused.value ? "Resume" : "Pause"');
  expect(timer).toContain('paused.value = !paused.value');
  expect(timer).toContain('prefers-reduced-motion: reduce');
  expect(timer).toContain('1000 : 100');
  expect(timer).toContain('document.hidden');
  expect(timer).toContain('addEventListener("visibilitychange"');
  expect(timer).toContain('removeEventListener("visibilitychange"');
  expect(timer).toContain('role="timer"');
  expect(timer).toContain('aria-label="Time elapsed on this page"');
  expect(timer).toContain('aria-live="off"');
  expect(timer).not.toContain('onConnect');
  expect(timer).not.toContain('ssr: false');
  expect(timer).not.toMatch(/connectedCallback|disconnectedCallback/);
});

test('the shared static shell owns all page chrome and imports no client code', () => {
  const shell = readTemplate('app/components/site-shell.tsx');
  expect(shell).toContain('export default function SiteShell');
  expect(shell).toContain('props.currentPath');
  expect(shell).toContain('{props.children}');
  expect(shell).not.toContain('export const openElement');
  expect(shell).not.toMatch(/extends OpenElement|root:|styles:|signal\(|effect\(|ref\(|on[A-Z]/);
  for (const target of ['href="/"', 'href="/about"', 'href="/api/ping"']) {
    expect(shell).toContain(target);
  }
  expect(shell).toContain('site-head');
  expect(shell).toContain('site-foot');
  expect(shell).toContain('tabindex="-1"');
  expect(shell).toContain('focus:fixed');
  expect(shell).toContain('focus:top-3');
  expect(shell).toContain('focus:start-4');
  expect(shell).toContain('focus:z-50');
  expect(shell).toContain('focus:rounded-(--radius-l)');
  expect(shell).toContain('focus:bg-brand');
  expect(shell).toContain('focus:text-brand-ink');
  for (const path of ['app/components/site-shell.tsx', ...Object.keys(starterPages)]) {
    expect(readTemplate(path), path).not.toMatch(/>[^<>{}\n]*'[a-z]/);
  }
});

test('the document and counter use utilities from the starter theme', () => {
  const tokens = readTemplate('app/styles/theme.css');
  for (const entry of [
    '@theme static {',
    ':root {',
    'body {',
    '::selection {',
    'color-scheme: light dark;',
    '--color-paper:',
    '--color-surface:',
    '--color-ink:',
    '--color-ink-soft:',
    '--color-line:',
    '--color-brand:',
    '--color-brand-ink:',
    '--color-brand-soft:',
    '--color-ok:',
    'my-counter button {',
    'live-timer:defined ~ .timer-note {',
    '@media (scripting: none)',
    'button:disabled',
    'GrayText',
  ])
    expect(tokens).toContain(entry);
  expect(tokens).not.toContain('my-counter:not(:defined)');
  expect(tokens).not.toContain('@media (prefers-color-scheme: dark)');
  expect(readTemplate('vite.config.ts')).not.toContain('headFragments');

  const markup = [
    'app/components/site-shell.tsx',
    ...Object.keys(starterPages),
    'app/components/my-counter.tsx',
  ]
    .map(readTemplate)
    .join('\n');
  for (const utility of [
    'max-w-(--content-width)',
    'text-ink-soft',
    'text-brand',
    'border-line',
    'bg-paper',
    'rounded-(--radius-l)',
    'tabular-nums',
  ])
    expect(markup).toContain(utility);
});

test('Light DOM component styles are imported without shadow selectors', () => {
  const sheet = (name: string) =>
    readTemplate(`app/components/${name}.css`)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
  expect(sheet('my-counter')).toMatch(/^my-counter\s*\{[^{}]*display:\s*inline-block;[^{}]*\}$/);
  expect(sheet('my-counter')).not.toContain(':host');
  expect(readTemplate('app/components/my-counter.tsx')).toContain('import "./my-counter.css";');
  const timer = readTemplate('app/components/live-timer.tsx');
  expect(timer).toContain('tabular-nums');
  expect(timer).toContain('text-brand');
  expect(timer).not.toContain('.css');
});

test('starter shares light and dark ink and paper across the document and islands (#1582)', () => {
  const theme = readTemplate('app/styles/theme.css');
  expect(theme).toContain('--color-primary: var(--color-ink)');
  expect(theme).toContain('--color-brand: var(--color-primary)');
  expect(theme).toContain('--color-brand-ink: var(--color-paper)');
  for (const token of ['ink', 'paper', 'brand-soft', 'ok']) {
    expect(theme).toContain(`--color-${token}: light-dark(`);
  }
  expect(theme).toContain('@media (forced-colors: active)');
});

test('TypeScript starter sources are pack-safe template payloads', () => {
  for (const path of [
    'vite.config.ts',
    'app/head.tsx',
    'app/components/site-shell.tsx',
    'app/components/my-counter.tsx',
    'app/components/live-timer.tsx',
    'app/routes/index.tsx',
    'app/routes/about.tsx',
    'app/routes/404.tsx',
    'app/routes/api/ping.ts',
    'tests/ping.test.ts',
  ]) {
    const logicalPath = join(packageDir, 'templates', path);
    expect(
      existsSync(logicalPath),
      `raw TypeScript source must not be packed: ${path}`,
    ).toBeFalsy();
    expect(
      existsSync(`${logicalPath}.tmpl`),
      `missing template payload: ${path}.tmpl`,
    ).toBeTruthy();
  }
});

test.skipIf(!buildSmokeAvailable)(
  'the generated showcase starter typechecks, builds, and keeps static pages JavaScript-free',
  async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-showcase-build-'));
    try {
      await runCreateOk(executable, tmpRoot, 'showcase-build', '--no-install', '--no-git');
      const appDir = join(tmpRoot, 'showcase-build');
      const nodeModules = join(appDir, 'node_modules');
      mkdirSync(join(nodeModules, '@openelement'), { recursive: true });
      mkdirSync(join(nodeModules, '@types'), { recursive: true });
      for (const pkg of ['router', 'element', 'compiler', 'protocol'] as const) {
        symlinkSync(join(repoRoot, 'packages', pkg), join(nodeModules, '@openelement', pkg), 'dir');
      }
      symlinkSync(join(repoRoot, 'node_modules', 'vite'), join(nodeModules, 'vite'), 'dir');
      symlinkSync(
        join(repoRoot, 'node_modules', 'typescript'),
        join(nodeModules, 'typescript'),
        'dir',
      );
      symlinkSync(
        join(routerDir, 'node_modules', 'tailwindcss'),
        join(nodeModules, 'tailwindcss'),
        'dir',
      );
      symlinkSync(
        join(routerDir, 'node_modules', '@tailwindcss'),
        join(nodeModules, '@tailwindcss'),
        'dir',
      );
      symlinkSync(
        join(packageDir, 'node_modules', '@types', 'node'),
        join(nodeModules, '@types', 'node'),
        'dir',
      );

      // Generated sources demonstrate Beta 4 authoring only: no sidecar,
      // no globalThis boilerplate, and no imperative DOM queries.
      for (const path of [
        'app/components/my-counter.tsx',
        'app/components/live-timer.tsx',
        'app/components/site-shell.tsx',
        'app/routes/index.tsx',
        'app/routes/about.tsx',
        'app/routes/404.tsx',
      ]) {
        const source = readFileSync(join(appDir, path), 'utf8');
        expect(source, path).not.toContain('export const openElement');
        expect(source, path).not.toContain('globalThis.');
        expect(source, path).not.toContain('querySelector');
      }

      const tsc = spawnSync(process.execPath, [tscBin, '--noEmit'], {
        cwd: appDir,
        encoding: 'utf8',
        timeout: 120_000,
      });
      expect(tsc.status, `showcase tsc --noEmit:\n${tsc.stdout}${tsc.stderr}`).toEqual(0);

      const build = spawnSync(
        process.execPath,
        [join(routerDir, 'src', 'cli', 'cli.ts'), 'build'],
        { cwd: appDir, encoding: 'utf8', timeout: 120_000 },
      );
      expect(build.status, `showcase oe build:\n${build.stdout}${build.stderr}`).toEqual(0);

      const homeHtml = readFileSync(join(appDir, 'dist-public', 'index.html'), 'utf8');
      expect(homeHtml).toMatch(/<my-counter\b[^>]*data-oe-light/);
      expect(homeHtml).not.toContain('shadowrootmode');
      expect(homeHtml).toMatch(/<output[^>]*><!--oe:t:0-->0<!--oe:\/t:0--><\/output>/);
      expect(homeHtml).toMatch(/aria-label="Reset count"[^>]*disabled=""/);
      expect(homeHtml).toMatch(/<main[^>]*id="content"[^>]*tabindex="-1"/);
      expect(homeHtml).toContain('focus:not-sr-only focus:fixed');
      expect(homeHtml).toContain('role="group"');
      expect(homeHtml).toContain('aria-labelledby="counter-label"');
      expect(homeHtml).toMatch(/<span id="counter-label"[^>]*>\s*Count\s*<\/span>/);
      expect(homeHtml).toContain('aria-label="Decrease count"');
      expect(homeHtml).toContain('aria-label="Increase count"');
      expect(homeHtml).toContain('−');
      expect(homeHtml).toContain('<live-timer data-island-activate="only"></live-timer>');
      expect(homeHtml).toContain('<noscript>Enable JavaScript to start the timer.</noscript>');
      expect(homeHtml).not.toContain('seconds on this page');
      // The unified <MyCounter /> import carries no literal tag, so the route
      // document head must still link its authored stylesheet.
      const stylesheetHrefs = (html: string): string[] => {
        const head = html.slice(0, html.indexOf('</head>'));
        return [...head.matchAll(/<link\b[^>]*>/g)]
          .map(([tag]) => tag)
          .filter((tag) => /\brel="stylesheet"/.test(tag))
          .map((tag) => tag.match(/\bhref="([^"]+)"/)?.[1])
          .filter((href): href is string => typeof href === 'string');
      };
      const homeStylesheets = stylesheetHrefs(homeHtml);
      const myCounterStylesheets = homeStylesheets.filter((href) => {
        // The shared client CSS bundle is named client-<name>.css and may
        // mention island selectors too; the island's authored sheet is the
        // content-addressed file under /client/assets/.
        if (!/^\/client\/assets\/(?!client-)[^/]+\.css$/.test(href)) return false;
        const file = join(appDir, 'dist-public', href.replace(/^\//, ''));
        return existsSync(file) && readFileSync(file, 'utf8').includes('my-counter');
      });
      expect(myCounterStylesheets, `home stylesheets: ${homeStylesheets.join(', ')}`).toHaveLength(
        1,
      );
      const myCounterCss = readFileSync(
        join(appDir, 'dist-public', myCounterStylesheets[0]!.replace(/^\//, '')),
        'utf8',
      );
      expect(myCounterCss).toContain('my-counter');

      const aboutHtml = readFileSync(join(appDir, 'dist-public', 'about', 'index.html'), 'utf8');
      expect(aboutHtml).not.toMatch(
        /<script\b|rel=["']modulepreload["']|data-open-island-prefetch|\.js\b/i,
      );
      expect(stylesheetHrefs(aboutHtml)).not.toContain(myCounterStylesheets[0]);
      expect(aboutHtml).toContain('href="/about" aria-current="page"');
      expect(aboutHtml).toContain('Static first, interactive where it counts');
      expect(aboutHtml).toContain('site-head');
      expect(aboutHtml).toContain('site-foot');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  },
  180_000,
);

// The template payload must survive the SAME toolchain the generated app
// runs: the scaffold ships pre-formatted, so `npm run fmt` (oxfmt) and
// `npm run lint` (oxlint) are clean on a fresh scaffold out of the box. This
// gate re-materializes every template under its logical name into a scratch
// tree that carries NO config file — exactly what a scaffold is — and runs
// the repo's own oxfmt/oxlint over the copy, so the tools' DEFAULTS are what
// gets asserted (the scaffold ships no .oxfmtrc.json / .oxlintrc.json, and
// the two template files that used to pin vp's formatter defaults are gone).
// Skipped where the binaries are absent (the CI lane always has them).
const repoOxfmtBin = join(packageDir, '..', '..', 'node_modules', '.bin', 'oxfmt');
const repoOxlintBin = join(packageDir, '..', '..', 'node_modules', '.bin', 'oxlint');
const oxToolsAvailable = existsSync(repoOxfmtBin) && existsSync(repoOxlintBin);

/** [template payload, logical scaffold path] — the template-builder mapping. */
const TMPL_TO_LOGICAL: ReadonlyArray<readonly [string, string]> = TEMPLATE_FILES;

test.skipIf(!oxToolsAvailable)(
  'the template payload passes the toolchain it ships to (oxfmt --check + oxlint on logical copies)',
  () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-tmpl-lint-'));
    try {
      for (const [payload, logical] of TMPL_TO_LOGICAL) {
        const source = join(packageDir, 'templates', payload);
        expect(existsSync(source), `template payload must exist: ${payload}`).toBeTruthy();
        const target = join(tmpRoot, logical);
        mkdirSync(join(target, '..'), { recursive: true });
        copyFileSync(source, target);
      }
      // Both tools resolve their config from the working directory they are
      // started in — and the copy has none, so running from INSIDE it is the
      // default-configuration run a scaffold gets from `npm run fmt --check` /
      // `npm run lint`. (Running from the repository root would apply THIS
      // repo's .oxfmtrc.json / .oxlintrc.json instead: measured, and not what
      // a consumer sees.) An explicit /dev/null stdin plus a hard timeout keep
      // a tool that waits on a stream from wedging the vitest project; the
      // assertion itself — a fresh scaffold is format-clean and lint-clean
      // under the tools it ships — is unchanged from the vp-era gate.
      const spawnOpts = {
        cwd: tmpRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'] as const,
        timeout: 120_000,
      };
      const fmt = spawnSync(repoOxfmtBin, ['--check', '.'], spawnOpts);
      expect(
        fmt.status,
        `oxfmt --check flagged unformatted template payload:\n${fmt.stdout}${fmt.stderr}`,
      ).toEqual(0);
      const lint = spawnSync(repoOxlintBin, [], spawnOpts);
      expect(
        lint.status,
        `oxlint flagged the template payload:\n${lint.stdout}${lint.stderr}`,
      ).toEqual(0);
    } finally {
      rmSync(tmpRoot, { recursive: true });
    }
  },
);

test('starter app/head.tsx is the structural head convention (alpha.4)', () => {
  const source = readTemplate('app/head.tsx');
  // Data entries only: the framework serializes them, the file never writes
  // markup. The showcase head carries the color-scheme declaration.
  expect(source.includes('export default ['), source).toBeTruthy();
  expect(/\{\s*meta:\s*\{/.test(source), source).toBeTruthy();
  // A raw HTML string is not a head entry: the convention is structured.
  expect(source.includes('<meta '), source).toBeFalsy();
  expect(source.includes('<link '), source).toBeFalsy();
  // No host APIs: the module is a build artifact, not a runtime read.
  expect(source.includes('readFileSync'), source).toBeFalsy();
  // The head-resolution story stays aligned with actual behavior (alpha.14):
  // a route's title/description update only <title> and the meta description,
  // og:* pairs keep the site-wide defaults, and head.meta overrides per
  // property. The retired "wins for crawlers" phrasing claimed more.
  expect(source.includes('wins for crawlers'), source).toBeFalsy();
  expect(source.includes('head.meta'), source).toBeTruthy();
});

test('starter vite.config.ts keeps framework options in one home', () => {
  const source = readTemplate('vite.config.ts');
  expect(source).toContain('openElement({');
  expect(source).toContain('tailwind: { theme: ["app/styles/theme.css"] }');
  expect(source).toContain('head: {');
  // The raw-head channel has no home in framework options, and the retired
  // inline spelling must not reappear.
  expect(source.includes('inject'), source).toBeFalsy();
  expect(source.includes('html:'), source).toBeFalsy();
});

test('generated README leads to the first edit and documents the lifecycle', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  const readme = templates['README.md'];
  expect(readme).toMatch(/npm run dev[\s\S]+Edit the heading in `app\/routes\/index\.tsx`/);
  for (const entry of [
    'npm test',
    'npm run build',
    'npm start',
    '/about',
    '/404',
    '/api/ping',
    'my-counter',
    'live-timer',
  ]) {
    expect(readme).toContain(entry);
  }
  expect(readme).toContain('oe explain');
  expect(readme).toContain('oe doctor');
  expect(readme).toContain('shadowrootmode="open"');
  expect(readme).toContain('hydrate="only"');
  expect(readme).not.toContain('export const openElement');
  expect(readme).toContain('app-wide claim bootstrap');
});

test('embedded CLI version matches its package manifest', () => {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const versionSource = readFileSync(join(packageDir, 'src', 'version.ts'), 'utf8');
  expect(versionSource.includes(`'${manifest.version}'`)).toBeTruthy();
});

test('create README documents the versionless canonical install and registry-truth pins', () => {
  const readme = readFileSync(join(packageDir, 'README.md'), 'utf8');
  const installs = [
    ...readme.matchAll(
      /(?:(?:npm exec|npx|pnpm dlx)[^\n`]*@openelement\/create|npm create @openelement)(@([^\s`]+))?/g,
    ),
  ];
  expect(installs.length > 0, 'README must document at least one install command').toBeTruthy();
  // Since the alpha.11 ruling the documented install rides `latest`, so the
  // canonical spelling is versionless: npm's `@scope` initializer alias
  // resolves a bare `@openelement` to `@openelement/create` at the scope's
  // default dist-tag. The primary path is the builder's own string, never a
  // hand-typed copy.
  expect(
    readme.includes(createInstallCommand('my-app')),
    `the primary install path must be the canonical versionless command: ${createInstallCommand('my-app')}`,
  ).toBeTruthy();
  // The retired channel spelling must not creep back into the install paths:
  // a tagged copy pins a channel on purpose (the 0.43 maintenance line, an
  // exact-version pin), never the default entry.
  expect(
    !readme.includes('@openelement@alpha'),
    'the install entry must not route through the alpha channel',
  ).toBeTruthy();
  // The exact-version pin is bound to registry truth (release-state.json), not
  // to the source-tree version: before the release is served under `latest`
  // the README must not advertise it; once it is, the README must. The
  // README's exact pin documents what the versionless install resolves, so the
  // binding is that dist-tag — a version served only under `latest` must not
  // force the README to advertise a version `@alpha` does not serve yet.
  const releaseState = JSON.parse(
    readFileSync(join(packageDir, '..', '..', 'docs', 'release', 'release-state.json')),
  );
  const createRegistry = releaseState.packages.find(
    (p: { name: string }) => p.name === '@openelement/create',
  ).registry;
  const isPublished = createRegistry.latest === CREATE_VERSION;
  // The exact version may be pinned in either documented spelling: the full
  // package specifier (`@openelement/create@<v>`, the npx/pnpm alternates) or
  // the canonical alias form (`npm create @openelement@<v>`, which npm resolves
  // to the same package at that version).
  const documentsExactVersion =
    readme.includes(`@openelement/create@${CREATE_VERSION}`) ||
    readme.includes(`@openelement@${CREATE_VERSION}`);
  expect(
    documentsExactVersion === isPublished,
    isPublished
      ? `README must document the exact version @latest resolves: @${CREATE_VERSION}`
      : `README must not pin the version @latest does not serve yet: @${CREATE_VERSION}`,
  ).toBeTruthy();
});

test('Create and all support-distribution packages share one release version', () => {
  const versions = ['router', 'create', 'element'].map(
    (name) =>
      JSON.parse(readFileSync(join(packageDir, '..', name, 'package.json'), 'utf8'))
        .version as string,
  );
  expect([...new Set(versions)]).toEqual([resolveVersions().router]);
});

test('the Oros template uses the default theme, real Markdown templates and the current Oros floor', async () => {
  const orosManifest = JSON.parse(
    readFileSync(join(packageDir, '..', '..', 'oros', 'package.json'), 'utf8'),
  ) as { version: string };
  expect(OROS_STARTER_VERSION).toEqual(orosManifest.version);
  const templates = await buildTemplates(resolveVersions(), 'my-docs', 'oros');
  expect(Object.keys(templates).sort()).toEqual([
    '.gitignore',
    '.node-version',
    'docs/api.md',
    'docs/guide.md',
    'docs/index.md',
    'docs/zh/api.md',
    'docs/zh/guide.md',
    'docs/zh/index.md',
    'oros.config.mjs',
    'package.json',
  ]);
  expect(templates['oros.config.mjs']).toBe(
    "export default { title: 'my-docs', base: '/', search: true };\n",
  );
  expect(templates['theme.css']).toBeUndefined();
  const manifest = JSON.parse(templates['package.json']!) as {
    devDependencies: Record<string, string>;
    engines?: { node?: string };
  };
  expect(manifest.devDependencies['@openelement/oros']).toEqual('>=' + orosManifest.version);
  expect(manifest.engines?.node).toBe('>=22.18');
  expect(templates['.node-version']?.trim()).toBe('22.18.0');
});

test('Create rejects mixed product versions instead of silently generating', () => {
  assertThrowsIncludes(
    () =>
      assertUnifiedProductVersions({
        router: '0.41.0-alpha.12',
        element: '0.41.0-alpha.13',
      }),
    Error,
    'same-version release invariant',
  );
});

test('async template build returns deterministic path order', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  expect(Object.keys(templates)).toEqual(Object.keys(templates).toSorted());
  expect(Object.values(templates).some((content) => content.includes('${v.'))).toBeFalsy();
});

test('generated starter carries no non-npm registry reference', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  const pkg = JSON.parse(templates['package.json']);
  expect(pkg.name).toEqual('sample-app');
  expect(pkg.private).toEqual(true);
  // Packed first-party modules carry no non-npm registry specifiers, so the
  // starter needs no JSR aliases and no registry mapping: npm is the only
  // public registry.
  expect('.npmrc' in templates).toBeFalsy();
  for (const value of Object.values(pkg.dependencies as Record<string, string>)) {
    expect(value.includes('@jsr/'), `dependency must not reference @jsr: ${value}`).toBeFalsy();
    expect(value.startsWith('jsr:'), `dependency must not use jsr: ${value}`).toBeFalsy();
    expect(
      value.startsWith('npm:@jsr/'),
      `dependency must not use the retired JSR alias: ${value}`,
    ).toBeFalsy();
  }
  // Parse, don't substring: a non-npm registry might hide behind a proxy
  // subdomain.
  const serialized = JSON.stringify(templates);
  const templateUrls = serialized.match(/https?:\/\/[^"'\\\s]+/g) ?? [];
  for (const url of templateUrls) {
    const host = new URL(url).hostname;
    expect(
      host === 'jsr.io' || host.endsWith('.jsr.io'),
      `starter must not route through the JSR registry: ${url}`,
    ).toBeFalsy();
  }
  // Host-boundary match, so "notnpm.jsr.io.evil" cannot pass as a non-match.
  expect(
    /(^|[^a-z0-9.-])npm\.jsr\.io([^a-z0-9.-]|$)/i.test(serialized),
    'starter must not mention the JSR npm proxy',
  ).toBeFalsy();
  expect(/@jsr\//.test(serialized), 'starter must not use @jsr scopes').toBeFalsy();
});

test('generated Node starter has a manager-neutral lifecycle', async () => {
  const templates = await buildTemplates(resolveVersions(), 'sample-app');
  assertNodeManifests(Object.keys(templates));
  const pkg = JSON.parse(templates['package.json']);
  expect(pkg.scripts.dev).toEqual('oe dev');
  expect(pkg.scripts.typecheck).toEqual('tsc --noEmit');
});

test('generated starter floats the OpenElement dependencies from the current minimum', async () => {
  const versions = resolveVersions();
  const pkg = JSON.parse((await buildTemplates(versions, 'sample-app'))['package.json']);
  // The release that produced the scaffold is its minimum.
  expect(pkg.devDependencies['@openelement/compiler']).toBeUndefined();
  expect(pkg.dependencies['@openelement/router']).toEqual(`>=${versions.router}`);
  expect(pkg.dependencies['@openelement/element']).toEqual(`>=${versions.element}`);
});

test('starter pins the Vite tree directly, aligned with the router', async () => {
  const raw = JSON.parse(readTemplate('package.json.tmpl'));
  // The direct-pin form (alpha.15): `vite` is a plain devDependency at the
  // exact version the router itself dev-pins (its optional peer stays the
  // floor), so a single Vite copy is guaranteed by the starter pin — no
  // workspace catalog, no `vite@*` override, and no Vite+ build to alias onto.
  const generated = JSON.parse(
    (await buildTemplates(resolveVersions(), 'sample-app'))['package.json'],
  );
  const routerManifest = JSON.parse(readFileSync(join(packageDir, '..', 'router', 'package.json')));
  const compilerManifest = JSON.parse(
    readFileSync(join(packageDir, '..', 'compiler', 'package.json')),
  );
  expect(routerManifest.peerDependencies.vite).toEqual('>=8.1.7');
  expect(routerManifest.dependencies.vite).toBeUndefined();
  expect(raw.devDependencies.vite).toEqual(routerManifest.devDependencies.vite);
  expect(generated.devDependencies.vite).toEqual(routerManifest.devDependencies.vite);
  expect(raw.devDependencies['vite-plus']).toEqual(undefined);
  expect(generated.devDependencies['vite-plus']).toEqual(undefined);
  // The build-time TypeScript pin stays aligned with @openelement/compiler.
  expect(raw.devDependencies.typescript).toEqual(compilerManifest.dependencies.typescript);
  expect(generated.devDependencies).not.toHaveProperty('hono');
  expect(generated.devDependencies).not.toHaveProperty('@hono/vite-dev-server');
  // The two formatter/linter tools are the repo's own pins, so the scaffold
  // formats and lints exactly like the repository it was generated from.
  const repoManifest = JSON.parse(
    readFileSync(join(packageDir, '..', '..', 'package.json'), 'utf8'),
  );
  expect(raw.devDependencies.oxfmt).toEqual(repoManifest.devDependencies.oxfmt);
  expect(raw.devDependencies.oxlint).toEqual(repoManifest.devDependencies.oxlint);
  // TPL-01: the Node type surface is the repo's own exact pin. The generated
  // tsconfig names "node" in its `types` allowlist, so the starter must ship
  // the same @types/node the repository type-checks its own Node code with —
  // aligned the same way the Vite, TypeScript, oxfmt and oxlint pins are.
  expect(raw.devDependencies['@types/node']).toEqual(repoManifest.devDependencies['@types/node']);
  // No browser-automation dependency ships with the starter (owner ruling
  // 2026-10-09): the packed starter setup adds the root's Playwright pin to
  // the scaffolded manifest before installing (consumer-packaged-starter-setup.ts).
  expect(JSON.stringify(raw).includes('@playwright/test')).toBeFalsy();
  expect(JSON.stringify(generated).includes('@playwright/test')).toBeFalsy();
});
