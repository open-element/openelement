/**
 * GH #1847 (P1, silent) — a COMPOSING light island's declared `styles` sheet is
 * silently dropped.
 *
 * A light generated island that composes an imported function component (the
 * cross-module recipe shape of the CRM `customer-form` island) has no
 * single-module compiler identity at island-SCAN time: the scan runs before the
 * Vite host's recipe facts exist, so its one-module compile reports
 * `lane-refused`. The style admission used to answer `[]` for that kind on the
 * assumption that "the compiler transform is the authoritative build-failure
 * reporter" — but the recipe transform ACCEPTS the module, so nothing reported
 * the lost sheet: the build succeeded with no emitted CSS, no document link and
 * no diagnostic.
 *
 * This row drives the REAL Router build CLI over a temporary app outside the
 * repo (the `island-style-build` harness) and then executes the built
 * request-time server in-process, so the assertion is on the served HTML:
 *   - the composing light island's sheet is a content-addressed emitted asset,
 *     scoped exactly like a non-composing light island's sheet;
 *   - the served page head links BOTH the composing island's sheet and the
 *     non-composing control's sheet, exactly once each (the control proves the
 *     fix did not regress the working path, and ordering stays one pipeline);
 *   - the composing island actually rendered server-side (its shared child's
 *     content is in the HTML), so the sheet is not linked for a host that never
 *     renders;
 *   - a composing SHADOW-root island that declares styles fails the build with
 *     the coded island-style diagnostic instead of dropping the sheet silently
 *     (the cross-module scan cannot prove the DSD template carrier).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createFetchHandler, importRequestTimeServer } from '../src/vite/internal/static-serve.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');

/** The composing island and its shared child (the CRM `customer-form` shape). */
const COMPOSING_TAG = 'customer-form';
const CONTROL_TAG = 'plain-card';
const SHADOW_TAG = 'shadow-form';

const COMPOSING_SHEET = `.customer-form { color: rgb(11, 22, 33); }\n.fields { font-weight: 600; }\n`;
const CONTROL_SHEET = `.plain-card { color: rgb(44, 55, 66); }\n`;
const SHADOW_SHEET = `.shadow-form { color: rgb(77, 88, 99); }\n`;

const fixtureRoots: string[] = [];

async function write(joinPath: string, content: string): Promise<void> {
  await mkdir(joinPath.slice(0, joinPath.lastIndexOf('/')), { recursive: true });
  await writeFile(joinPath, content, 'utf8');
}

const COMPOSING_ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { CustomerFields } from '../components/customer-fields.tsx';

export const openElement = defineIslandConfig({
  tag: '${COMPOSING_TAG}',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  styles: ['./customer-form.css'],
  properties: {
    nameValue: { default: '' },
  },
});

export default function CustomerForm(props: { nameValue: string }) {
  return (
    <form class="customer-form">
      <CustomerFields name={props.nameValue} />
    </form>
  );
}
`;

/** The imported shared child: a NAMED function component, cross-module recipe. */
const SHARED_CHILD = `/** @jsxImportSource @openelement/element */
export function CustomerFields(props: { name: string }) {
  return (
    <fieldset class="fields">
      <label class="field-label">{props.name}</label>
    </fieldset>
  );
}
`;

/** The non-composing control: a light island with its own declared sheet. */
const CONTROL_ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: '${CONTROL_TAG}',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  styles: ['./plain-card.css'],
});

export default function PlainCard() {
  return <article class="plain-card">plain control</article>;
}
`;

const SHADOW_ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { ShadowFields } from '../components/shadow-fields.tsx';

export const openElement = defineIslandConfig({
  tag: '${SHADOW_TAG}',
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  styles: ['./shadow-form.css'],
});

export default function ShadowForm() {
  return (
    <form class="shadow-form">
      <ShadowFields label="shadow" />
    </form>
  );
}
`;

const SHARED_SHADOW_CHILD = `/** @jsxImportSource @openelement/element */
export function ShadowFields(props: { label: string }) {
  return <fieldset class="shadow-fields"><label>{props.label}</label></fieldset>;
}
`;

const PAGE = `import { definePage } from '@openelement/router';

export function CustomerPage(props: { nameValue: string }) {
  return (
    <main class="page">
      <${COMPOSING_TAG} name-value={props.nameValue}></${COMPOSING_TAG}>
      <${CONTROL_TAG}></${CONTROL_TAG}>
    </main>
  );
}

export default definePage(CustomerPage, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return { nameValue: 'Acme' };
  },
});
`;

/** One app shell: the two light islands + the shared page that hosts them. */
async function createLightFixture(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'oe-composing-style-'));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDir = join(root, 'app');

  await write(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'oe-composing-style-proof', private: true, type: 'module' }),
  );
  await write(
    join(appDir, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      'export default defineConfig({ plugins: [openElement()] });',
      '',
    ].join('\n'),
  );
  await write(join(appDir, 'app', 'islands', 'customer-form.css'), COMPOSING_SHEET);
  await write(join(appDir, 'app', 'islands', 'customer-form.tsx'), COMPOSING_ISLAND);
  await write(join(appDir, 'app', 'islands', 'plain-card.css'), CONTROL_SHEET);
  await write(join(appDir, 'app', 'islands', 'plain-card.tsx'), CONTROL_ISLAND);
  await write(join(appDir, 'app', 'components', 'customer-fields.tsx'), SHARED_CHILD);
  await write(join(appDir, 'app', 'routes', 'index.tsx'), PAGE);
  await linkWorkspacePackages(appDir);
  return appDir;
}

/** The same shell, with a COMPOSING shadow island that declares a sheet. */
async function createShadowFixture(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'oe-composing-shadow-style-'));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDir = join(root, 'app');

  await write(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'oe-composing-shadow-style-proof', private: true, type: 'module' }),
  );
  await write(
    join(appDir, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      'export default defineConfig({ plugins: [openElement()] });',
      '',
    ].join('\n'),
  );
  await write(join(appDir, 'app', 'islands', 'shadow-form.css'), SHADOW_SHEET);
  await write(join(appDir, 'app', 'islands', 'shadow-form.tsx'), SHADOW_ISLAND);
  await write(join(appDir, 'app', 'components', 'shadow-fields.tsx'), SHARED_SHADOW_CHILD);
  await write(
    join(appDir, 'app', 'routes', 'index.tsx'),
    `import { definePage } from '@openelement/router';

export function ShadowPage() {
  return (
    <main class="page">
      <${SHADOW_TAG}></${SHADOW_TAG}>
    </main>
  );
}

export default definePage(ShadowPage, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return {};
  },
});
`,
  );
  await linkWorkspacePackages(appDir);
  return appDir;
}

/** pnpm-style symlinks to the workspace packages (the layout a consumer has). */
async function linkWorkspacePackages(appDir: string): Promise<void> {
  await mkdir(join(appDir, 'node_modules', '@openelement'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages', 'router'),
    join(appDir, 'node_modules', '@openelement', 'router'),
  );
  await symlink(
    join(REPO_ROOT, 'packages', 'element'),
    join(appDir, 'node_modules', '@openelement', 'element'),
  );
  await symlink(join(REPO_ROOT, 'node_modules', 'vite'), join(appDir, 'node_modules', 'vite'));
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'hono'),
    join(appDir, 'node_modules', 'hono'),
  );
}

async function runBuild(appDir: string): Promise<{ code: number; output: string }> {
  const build = spawn(process.execPath, [ROUTER_BUILD_CLI], { cwd: appDir });
  let output = '';
  build.stdout.on('data', (chunk) => (output += chunk));
  build.stderr.on('data', (chunk) => (output += chunk));
  const code = await new Promise<number>((resolve) => build.on('exit', (c) => resolve(c ?? -1)));
  return { code, output };
}

/** Every emitted `.css` asset under `dist/client/assets`, name → bytes. */
async function emittedCss(appDir: string): Promise<Map<string, string>> {
  const assetsDir = join(appDir, 'dist', 'client', 'assets');
  const result = new Map<string, string>();
  if (!existsSync(assetsDir)) return result;
  for (const file of (await readdir(assetsDir)).filter((name) => name.endsWith('.css')).sort()) {
    result.set(file, await readFile(join(assetsDir, file), 'utf8'));
  }
  return result;
}

/** Read the generated `dist/server/client-assets.js` manifest. */
async function clientAssetStyles(appDir: string): Promise<string[]> {
  const moduleText = await readFile(join(appDir, 'dist', 'server', 'client-assets.js'), 'utf8');
  const body = moduleText.replace('export const clientAssets', 'const clientAssets');
  return (new Function(`${body}; return clientAssets;`)() as { styles: string[] }).styles;
}

/** The hrefs the served page's head declares as marked component stylesheets. */
function documentStyleHrefs(html: string): string[] {
  return [
    ...html.matchAll(/<link rel="stylesheet" href="([^"]+)" data-oe-static-styles\s*\/>/g),
  ].map((match) => match[1]!);
}

/** Serve one request through the BUILT request-time server module. */
async function fetchBuilt(appDir: string, path: string): Promise<{ status: number; body: string }> {
  const distDir = join(appDir, 'dist');
  const serverMod = await importRequestTimeServer(join(distDir, 'server', 'index.js'));
  const handler = createFetchHandler({ distDir, serverMod } as never);
  const response = await handler(new Request(`http://localhost${path}`));
  return { status: response.status, body: await response.text() };
}

let lightApp: string;
let lightBuild: { code: number; output: string };
let lightCss: Map<string, string>;
let lightManifestStyles: string[];
let lightPage: { status: number; body: string };

let shadowApp: string;
let shadowBuild: { code: number; output: string };
let shadowCss: Map<string, string>;

beforeAll(async () => {
  lightApp = await createLightFixture();
  lightBuild = await runBuild(lightApp);
  lightCss = await emittedCss(lightApp);
  if (lightBuild.code === 0) {
    lightManifestStyles = await clientAssetStyles(lightApp);
    lightPage = await fetchBuilt(lightApp, '/');
  } else {
    lightManifestStyles = [];
    lightPage = { status: 0, body: '' };
  }

  shadowApp = await createShadowFixture();
  shadowBuild = await runBuild(shadowApp);
  shadowCss = await emittedCss(shadowApp);
}, 600_000);

afterAll(async () => {
  for (const root of fixtureRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

test('composing light island: the build emits its declared sheet (not silently dropped)', () => {
  expect(lightBuild.code, `light fixture build failed:\n${lightBuild.output}`).toBe(0);
  // Two styled light islands, two sheets: the composing island's sheet must be
  // a real content-addressed asset exactly like the non-composing control's.
  expect(lightCss.size, [...lightCss.keys()].join(', ')).toBe(2);
  const assets = [...lightCss.values()];
  const composing = assets.find((css) => css.includes('.customer-form'));
  const control = assets.find((css) => css.includes('.plain-card'));
  expect(composing, 'composing island sheet asset').toBeDefined();
  expect(control, 'non-composing control sheet asset').toBeDefined();
  // Same pipeline, same light-root scope rule: the island's tag is the native
  // `@scope` boundary for BOTH (composing or not).
  expect(composing!.replace(/\s+/g, '')).toContain(`@scope(${COMPOSING_TAG})`);
  expect(composing!.replace(/\s+/g, '')).toContain('.customer-form{color:#0b1621}');
  expect(control!.replace(/\s+/g, '')).toContain(`@scope(${CONTROL_TAG})`);
  // The client asset manifest carries both preloadable style URLs.
  expect(lightManifestStyles).toHaveLength(2);
  for (const file of lightCss.keys()) {
    expect(lightManifestStyles.some((url) => url.endsWith(file))).toBe(true);
  }
});

test('composing light island: the served page head links its sheet (and the control’s)', () => {
  expect(lightBuild.code, `light fixture build failed:\n${lightBuild.output}`).toBe(0);
  expect(lightPage.status, lightPage.body.slice(0, 400)).toBe(200);
  const hrefs = documentStyleHrefs(lightPage.body);
  expect(hrefs).toHaveLength(2);
  for (const file of lightCss.keys()) {
    const matching = hrefs.filter((href) => href.endsWith(file));
    // Exactly ONE delivery per sheet, never a duplicate link.
    expect(matching, `linked ${file}`).toHaveLength(1);
  }
});

test('composing light island: the island is actually server-rendered with its shared child', () => {
  expect(lightBuild.code, `light fixture build failed:\n${lightBuild.output}`).toBe(0);
  // The host AND its cross-module child content are in the served bytes: the
  // sheet is linked for a host that really renders.
  expect(lightPage.body).toContain(`<${COMPOSING_TAG}`);
  expect(lightPage.body).toContain('data-oe-light');
  expect(lightPage.body).toContain('class="customer-form"');
  expect(lightPage.body).toContain('class="fields"');
  expect(lightPage.body).toContain('Acme');
  // The non-composing control rendered too (its own SSR producer).
  expect(lightPage.body).toContain('plain control');
});

test('composing shadow island: a declared sheet fails closed with the coded diagnostic', () => {
  // A server-rendered shadow composite must declare its sheet INSIDE the DSD
  // template, and the single-module scan cannot prove the cross-module transform
  // emits the host producer. The sheet is never dropped silently: the build
  // fails closed with the existing island-style shadow-carrier code.
  expect(
    shadowBuild.code,
    `shadow fixture build unexpectedly succeeded:\n${shadowBuild.output}`,
  ).not.toBe(0);
  expect(shadowBuild.output).toContain('OE_ISLAND_STYLE_SHADOW_UNWIRED');
  expect(shadowBuild.output).toContain(SHADOW_TAG);
  expect(shadowCss.size, 'no asset for a sheet the build refused').toBe(0);
});
