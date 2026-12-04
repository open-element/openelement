/**
 * BL-10 (#1818/#1820) — shared recipe modules must not be cross-compiled by the
 * server-function grammar.
 *
 * A server function page hosts a generated light island; the island composes a
 * shared recipe module. The client build's server-rendered style-edge discovery
 * walks the server render graph (route -> island -> shared child) to collect
 * class candidates and used to compile EVERY walked module through the
 * server-function lane, so a shared child that the RECIPE lane admits was
 * refused by the server grammar:
 *
 *   app/components/probe-shared.tsx:1:32 - error OEC9032: the props parameter
 *   must be a plain identifier (a destructured props parameter)
 *   app/components/probe-shared.tsx:6:14 - error OEC9011: spread attributes are
 *   not supported by the compiler grammar
 *   ... OEC9032: this exported function renders JSX but is not an admitted
 *   server function component (own state / non-single-return component)
 *
 * The recipe-lane shapes pinned here are exactly the ones the recipe lane
 * admits (A18-06 increment B + #1820): own `signal` state, a one-level
 * destructured props parameter, and a JSX spread from a setup object literal.
 *
 * This row drives the REAL Router build CLI over a temporary app and asserts:
 *   - the build is green (the discovery classifies the module by the recipe
 *     graph's role facts and never feeds it to the server-function compiler);
 *   - the server-function page keeps its SSR output (behaviour unchanged);
 *   - the composed page works in real Chromium: SSR bytes, claim with zero
 *     mutations, the child's own-state update, and dispose.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serveFetch } from '../src/internal/node-http.ts';
import { createFetchHandler, importRequestTimeServer } from '../src/vite/internal/static-serve.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');
const ISLAND_TAG = 'probe-live';

const fixtureRoots: string[] = [];

async function write(joinPath: string, content: string): Promise<void> {
  await mkdir(joinPath.slice(0, joinPath.lastIndexOf('/')), { recursive: true });
  await writeFile(joinPath, content, 'utf8');
}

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

/** The shared recipe child: own state + destructured props + JSX spread. */
const SHARED_CHILD = `/** @jsxImportSource @openelement/element */
import { signal } from '@openelement/element';

export function ProbeShared({ label }: { label: string }) {
  const count = signal(0);
  // #1820: the spread source is a component-setup object literal with static
  // property names — the one spread shape the frontend proves.
  const wrapperAttrs = { 'data-kind': 'shared', role: 'status' };
  return (
    <p class="probe-shared" {...wrapperAttrs}>
      <b class="shared-label">{label}</b>
      <span class="shared-count">{count.value}</span>
      <button
        type="button"
        class="shared-bump"
        onClick={() => {
          count.value += 1;
        }}
      >
        bump
      </button>
    </p>
  );
}
`;

const ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { onDispose } from '@openelement/element';
import { ProbeShared } from '../components/probe-shared.tsx';

export const openElement = defineIslandConfig({
  tag: '${ISLAND_TAG}',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: '' } },
});

export default function ProbeLive(props: { label: string }) {
  onDispose((env) => {
    env.host.setAttribute('data-live-disposed', 'yes');
  });
  return (
    <section class="probe-live">
      <h1 class="live-heading">{props.label}</h1>
      <ProbeShared label={props.label} />
    </section>
  );
}
`;

/** A SERVER FUNCTION page hosting the island (its behaviour must not change). */
const ROUTE = `import { definePage } from '@openelement/router';

export function LivePage(props: { greeting: string }) {
  return (
    <main class="page">
      <h2 id="page-heading">{props.greeting}</h2>
      <${ISLAND_TAG} label="from-page"></${ISLAND_TAG}>
    </main>
  );
}

export default definePage(LivePage, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return { greeting: 'page-heading-text' };
  },
});
`;

/** A server-function page that still uses an unsupported server-lane shape. */
const SERVER_SPREAD_ROUTE = `import { definePage } from '@openelement/router';

export function SpreadPage() {
  const frameAttrs = { id: 'spread-frame', 'data-kind': 'page' };
  return <div {...frameAttrs}>server-function page</div>;
}

export default definePage(SpreadPage, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return {};
  },
});
`;

/** A shared recipe child with a shape the RECIPE lane refuses (a condition). */
const CONDITIONAL_CHILD = `/** @jsxImportSource @openelement/element */
export function ProbeShared(props: { label: string }) {
  return (
    <p class="probe-shared">
      {props.label ? <b class="shared-label">{props.label}</b> : null}
    </p>
  );
}
`;

async function createApp(prefix: string): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), prefix));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDir = join(root, 'app');
  await write(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'oe-crosslane-shared-proof', private: true, type: 'module' }),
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
  await linkWorkspacePackages(appDir);
  return appDir;
}

async function runBuild(
  appDir: string,
  ...args: string[]
): Promise<{ code: number; output: string }> {
  const build = spawn(process.execPath, [ROUTER_BUILD_CLI, ...args], { cwd: appDir });
  let output = '';
  build.stdout.on('data', (chunk) => (output += chunk));
  build.stderr.on('data', (chunk) => (output += chunk));
  const code = await new Promise<number>((resolve) => build.on('exit', (c) => resolve(c ?? -1)));
  return { code, output };
}

let app: string;
let build: { code: number; output: string };
let serverDiagnosticApp: string;
let serverDiagnosticBuild: { code: number; output: string };
let refusedShapeApp: string;
let refusedShapeBuild: { code: number; output: string };

beforeAll(async () => {
  app = await createApp('oe-crosslane-shared-');
  await write(join(app, 'app', 'components', 'probe-shared.tsx'), SHARED_CHILD);
  await write(join(app, 'app', 'islands', 'probe-live.tsx'), ISLAND);
  await write(join(app, 'app', 'routes', 'index.tsx'), ROUTE);
  build = await runBuild(app);

  serverDiagnosticApp = await createApp('oe-crosslane-server-diag-');
  await write(join(serverDiagnosticApp, 'app', 'routes', 'index.tsx'), SERVER_SPREAD_ROUTE);
  serverDiagnosticBuild = await runBuild(serverDiagnosticApp);

  refusedShapeApp = await createApp('oe-crosslane-refused-shape-');
  await write(join(refusedShapeApp, 'app', 'components', 'probe-shared.tsx'), CONDITIONAL_CHILD);
  await write(join(refusedShapeApp, 'app', 'islands', 'probe-live.tsx'), ISLAND);
  await write(join(refusedShapeApp, 'app', 'routes', 'index.tsx'), ROUTE);
  refusedShapeBuild = await runBuild(refusedShapeApp);
}, 240_000);

afterAll(async () => {
  for (const root of fixtureRoots) await rm(root, { recursive: true, force: true }).catch(() => {});
}, 30_000);

test('the shared recipe child builds through the recipe lane, not the server lane', () => {
  expect(build.code, build.output).toBe(0);
  // The old coupling's exact codes must never appear again: the discovery must
  // not compile a recipe-graph module through the server-function grammar.
  expect(build.output).not.toContain('OEC9032');
  expect(build.output).not.toContain('OEC9011');
  expect(build.output).not.toContain('the props parameter must be a plain identifier');
  expect(build.output).not.toContain('spread attributes are not supported');
});

test('a bounded generic server route builds through style discovery and renders its row', async () => {
  const genericApp = await createApp('oe-crosslane-generic-');
  await write(
    join(genericApp, 'app/routes/index.tsx'),
    `import { definePage } from '@openelement/router';
type User = { name: string };
export function Table<T extends { name: string }>(props: { row: T }) {
  return <p>{props.row.name}</p>;
}
export function Page() { return <Table<User> row={{ name: 'Ada' }} />; }
export default definePage(Page, { renderIntent: { mode: 'static' } });
`,
  );
  const result = await runBuild(genericApp);
  expect(result.code, result.output).toBe(0);
  const html = await readFile(join(genericApp, 'dist/index.html'), 'utf8');
  expect(html).toContain('<p>Ada</p>');
});

test('an unbounded generic server route reports its authored Phase 2 diagnostic once', async () => {
  const genericApp = await createApp('oe-crosslane-unbounded-generic-');
  await write(
    join(genericApp, 'app/routes/index.tsx'),
    `export function Unknown<T>(props: { label: T }) { return <p>{String(props.label)}</p>; }
`,
  );
  const result = await runBuild(genericApp, '--diagnostics=json');
  const report = result.output.split('\n').find((line) => line.startsWith('{"format":'));
  expect(result.code, result.output).toBe(1);
  expect(report, result.output).toBeDefined();
  const diagnostics = JSON.parse(report!).diagnostics as Array<{ code: string }>;
  expect(diagnostics.filter(({ code }) => code === 'OEC9032')).toEqual([
    expect.objectContaining({
      file: 'app/routes/index.tsx',
      line: 1,
      column: 35,
      message: expect.stringContaining('cannot determine a server runtime type'),
    }),
  ]);
  expect(result.output).not.toContain('[3/3]');
});

test.each(['resolved', 'missing'] as const)(
  'a cross-file typed recipe spread uses the project declaration (%s)',
  async (declaration) => {
    const recipeApp = await createApp('oe-crosslane-typed-recipe-');
    await write(
      join(recipeApp, 'app/components/child.tsx'),
      `import type { ChildProps } from './input';
export function Child(props: ChildProps) { return <span {...props}>child</span>; }
`,
    );
    if (declaration === 'resolved') {
      await write(
        join(recipeApp, 'app/components/input.ts'),
        'export interface ChildProps { title: string }',
      );
    }
    await write(
      join(recipeApp, 'app/islands/probe-recipe.tsx'),
      `import { defineIslandConfig } from '@openelement/router';
import { Child } from '../components/child.tsx';
export const openElement = defineIslandConfig({tag: 'probe-recipe', root: 'shadow', hydrate: 'load'});
export default function Panel() {
  return <section><Child title="recipe-title" /></section>;
}
`,
    );
    await write(
      join(recipeApp, 'app/routes/index.tsx'),
      `import { definePage } from '@openelement/router';
import Panel from '../islands/probe-recipe.tsx';
export default definePage(Panel, { renderIntent: { mode: 'dynamic' }});
`,
    );
    const result = await runBuild(recipeApp, '--diagnostics=json');
    if (declaration === 'missing') {
      expect(result.code, result.output).toBe(1);
      const report = result.output.split('\n').find((line) => line.startsWith('{"format":'));
      expect(report, result.output).toBeDefined();
      const diagnostics = JSON.parse(report!).diagnostics as Array<{ code: string }>;
      expect(
        diagnostics.filter(
          ({ code }) => code === 'OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED',
        ),
      ).toEqual([
        expect.objectContaining({ file: 'app/islands/probe-recipe.tsx', line: 5, column: 19 }),
      ]);
      expect(result.output).not.toContain('[3/3]');
      return;
    }
    expect(result.code, result.output).toBe(0);
    const distDir = join(recipeApp, 'dist');
    const serverMod = await importRequestTimeServer(join(distDir, 'server/index.js'));
    const response = await createFetchHandler({ distDir, serverMod } as never)(
      new Request('http://localhost/'),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<span title="recipe-title">child</span>');
    const graph = await readFile(join(distDir, 'client/.vite/oe-browser-entry-graph.json'), 'utf8');
    expect(graph).toContain('app/components/child.tsx');
    expect(graph).not.toContain('app/components/input.ts');
  },
);

test('SSR renders the server-function page and the composed recipe child', async () => {
  expect(build.code, build.output).toBe(0);
  const distDir = join(app, 'dist');
  const serverMod = await importRequestTimeServer(join(distDir, 'server', 'index.js'));
  const handler = createFetchHandler({ distDir, serverMod } as never);
  const response = await handler(new Request('http://localhost/'));
  expect(response.status).toBe(200);
  const html = await response.text();
  // Server-function page behaviour is unchanged.
  expect(html).toContain('id="page-heading"');
  expect(html).toContain('page-heading-text');
  expect(html).not.toContain('<template shadowrootmode="open">');
  // The composed recipe child rendered server-side with its spread attributes.
  expect(html).toContain(`<${ISLAND_TAG}`);
  expect(html).toContain('class="probe-shared"');
  expect(html).toContain('data-kind="shared"');
  expect(html).toContain('role="status"');
  expect(html).toContain('class="shared-label"');
  expect(html).toContain('from-page');
  expect(html).toContain('class="shared-count"');
  // The text carries the claim markers (the child's own-state slot).
  expect(html).toMatch(/class="shared-count"><!--oe:t:\d+-->0<!--oe:\/t:\d+-->/);
});

test('the composed page claims, updates and disposes in Chromium', async () => {
  expect(build.code, build.output).toBe(0);
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const distDir = join(app, 'dist');
  const serverMod = await importRequestTimeServer(join(distDir, 'server', 'index.js'));
  const handler = createFetchHandler({ distDir, serverMod } as never);
  const server = serveFetch({ hostname: '127.0.0.1', port: 0, handler });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('No loopback address');
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.addInitScript((tag: string) => {
      const capture: {
        seen: boolean;
        innerHTML: string;
        textContent: string;
        mutations: number;
        labelNode: Node | null;
      } = { seen: false, innerHTML: '', textContent: '', mutations: 0, labelNode: null };
      (globalThis as unknown as { __oeCrossLaneCapture: typeof capture }).__oeCrossLaneCapture =
        capture;
      const originalDefine = customElements.define.bind(customElements);
      customElements.define = function (name, ctor, options) {
        if (name === tag && !capture.seen) {
          const host = document.querySelector(tag);
          if (host !== null) {
            capture.seen = true;
            capture.innerHTML = host.innerHTML;
            capture.textContent = host.textContent ?? '';
            capture.labelNode = host.querySelector('.shared-label');
            const observer = new MutationObserver((records) => {
              capture.mutations += records.length;
            });
            observer.observe(host, {
              attributes: true,
              characterData: true,
              childList: true,
              subtree: true,
            });
          }
        }
        return originalDefine(name, ctor, options as ElementDefinitionOptions | undefined);
      };
    }, ISLAND_TAG);
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction((tag: string) => customElements.get(tag) !== undefined, ISLAND_TAG);
    await page.waitForTimeout(200);

    const claimed = await page.evaluate((tag: string) => {
      const capture = (
        globalThis as unknown as {
          __oeCrossLaneCapture: {
            seen: boolean;
            innerHTML: string;
            textContent: string;
            mutations: number;
            labelNode: Node | null;
          };
        }
      ).__oeCrossLaneCapture;
      const host = document.querySelector(tag);
      return {
        seen: capture.seen,
        mutations: capture.mutations,
        sameLabel:
          capture.labelNode !== null && capture.labelNode === host?.querySelector('.shared-label'),
        textAfter: host?.textContent ?? '',
      };
    }, ISLAND_TAG);
    expect(claimed.seen).toBe(true);
    // Claim adopts the server-rendered tree in place: zero mutations.
    expect(claimed.mutations).toBe(0);
    expect(claimed.sameLabel).toBe(true);
    expect(claimed.textAfter).toContain('from-page');
    expect(claimed.textAfter).toContain('0');

    // Update: the recipe child's OWN state write renders only its own slot.
    await page.locator(`.shared-bump`).click();
    await page.waitForFunction(() => document.querySelector('.shared-count')?.textContent === '1');
    // The spread attributes survive claim and update.
    const kind = await page.evaluate(() =>
      document.querySelector('.probe-shared')?.getAttribute('data-kind'),
    );
    expect(kind).toBe('shared');

    // Dispose: the island's teardown runs the authored onDispose and releases
    // the composed child's projection.
    await page.evaluate((tag: string) => {
      (document.querySelector(tag) as HTMLElement & { dispose?: () => void }).dispose?.();
    }, ISLAND_TAG);
    const disposed = await page.evaluate(
      (tag: string) => document.querySelector(tag)?.getAttribute('data-live-disposed'),
      ISLAND_TAG,
    );
    expect(disposed).toBe('yes');
  } finally {
    await browser.close();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}, 60_000);

test('server-function pages keep the server-lane diagnostics unchanged', () => {
  // Negative control: the recipe classification only owns the modules the
  // recipe graph names. A server-function page with a spread attribute is not a
  // recipe module, so the server lane still refuses it with its own code.
  expect(serverDiagnosticBuild.code).not.toBe(0);
  expect(serverDiagnosticBuild.output).toContain('app/routes/index.tsx:5:15 - error OEC9011');
  expect(serverDiagnosticBuild.output).toContain('spread attributes are not supported');
  expect(serverDiagnosticBuild.output).not.toContain('OEC9032');
  expect(serverDiagnosticBuild.output).not.toContain('OEIR_GENERATED_ELEMENT_RECIPE');
});

test('an unsupported recipe-child shape still refuses with the recipe-lane code', () => {
  // The discovery asks the recipe lane for candidates and swallows that
  // refusal (the transform is the authoritative reporter); the build still
  // fails closed with the recipe lane's coded, authored-located diagnostic.
  expect(refusedShapeBuild.code).not.toBe(0);
  expect(refusedShapeBuild.output).toContain('OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED');
  expect(refusedShapeBuild.output).toContain('it contains a condition or a list');
  expect(refusedShapeBuild.output).not.toContain('OEC9032');
  expect(refusedShapeBuild.output).not.toContain('OEC9011');
});

test('a block arrow page typechecks and builds escaped static HTML without a client graph', async () => {
  const root = await createApp('oe-server-guard-arrow-');
  const authored = join(root, 'app/routes/index.tsx');
  await write(
    authored,
    `import { definePage } from '@openelement/router';
export const Page = (props: { visible: boolean; text: boolean; model: { title: string; body: string } }) => {
  const model = props.model;
  const label = model.title.trim();
  if (props.text) return label;
  return props.visible ? <main title={label}>{model.body}</main> : label;
};
export default definePage(Page, {
  renderIntent: { mode: 'static' },
  props: () => ({ visible: true, text: false, model: { title: ' <quote> ', body: '<order>' } }),
});
`,
  );
  const program = ts.createProgram([authored], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@openelement/element',
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(
    diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
  ).toEqual([]);
  const receipt = await runBuild(root);
  expect(receipt.code, receipt.output).toBe(0);
  const html = await readFile(join(root, 'dist/index.html'), 'utf8');
  expect(html).toContain('<main title="&lt;quote&gt;">&lt;order&gt;</main>');
  expect(html).not.toMatch(/<script\b|modulepreload/);
}, 60_000);
