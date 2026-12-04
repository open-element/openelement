/**
 * BL-7 (#1818) — a generated page root that composes an imported component
 * must compile through the SAME cross-module lane as an island.
 *
 * The authored shape (the natural one the CRM increment-3 probe wrote):
 *
 *   app/routes/index.tsx  -> definePage(imported generated page island)
 *   app/islands/page-probe.tsx (root: 'shadow') -> <ProbeBadge label={…}/>
 *   app/components/probe-badge.tsx (shared function component)
 *
 * The SSG island/declared-tag scans resolve a composing module's generated-host
 * identity with the SINGLE-module compiler entry — they run before a Vite host's
 * recipe facts exist — so the imported `<ProbeBadge>` used to be recorded as
 * `lane-refused` (OEIR_LEAF_UNKNOWN_COMPONENT) and the classifier then refused
 * the page with "light-no-producer". The compiler's CROSS-MODULE entry admits
 * the same source and emits the `<Name>__ssrHost` producer the page root renders
 * through.
 *
 * This row drives the REAL Router build CLI over temporary apps and asserts:
 *   - the shadow-root composing page root builds, SSR emits the composed
 *     content inside the DSD template, and the page root claim/update/dispose
 *     phases work in real Chromium (server-node adoption, no claim mutation,
 *     the composed child's dynamic text updates, the root's onDispose runs);
 *   - a LIGHT-root composing page root still fails closed with the coded
 *     generated-page diagnostic (the compiler emits no DSD host producer for a
 *     light root, so the page-root carrier does not exist — the refusal must
 *     stay honest, not become a runtime PROGRAM_MISSING);
 *   - an unsupported composition (a component the recipe lane cannot admit)
 *     fails closed with a CODED compiler diagnostic instead of an uncoded
 *     crash.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serveFetch } from '../src/internal/node-http.ts';
import { createFetchHandler, importRequestTimeServer } from '../src/vite/internal/static-serve.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');
const PAGE_ROOT_TAG = 'page-probe';

const fixtureRoots: string[] = [];

async function write(joinPath: string, content: string): Promise<void> {
  await mkdir(joinPath.slice(0, joinPath.lastIndexOf('/')), { recursive: true });
  await writeFile(joinPath, content, 'utf8');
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

async function createApp(prefix: string): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), prefix));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDir = join(root, 'app');
  await write(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'oe-page-root-proof', private: true, type: 'module' }),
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

const BADGE = `/** @jsxImportSource @openelement/element */
export function ProbeBadge(props: { label: string }) {
  return <span class="probe-badge" data-badge=""><b>{props.label}</b></span>;
}
`;

const SHADOW_PAGE_ROOT = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { onDispose, signal } from '@openelement/element';
import { ProbeBadge } from '../components/probe-badge.tsx';

export const openElement = defineIslandConfig({
  tag: '${PAGE_ROOT_TAG}',
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
});

export default function PageProbe() {
  const count = signal(0);
  onDispose((env) => {
    env.host.setAttribute('data-probe-disposed', 'yes');
  });
  return (
    <section class="page-probe" data-proof="page-root">
      <h1 id="probe-heading">generated page root</h1>
      <ProbeBadge label={\`badge-\${count.value}\`} />
      <button
        type="button"
        id="probe-increment"
        onClick={() => {
          count.value += 1;
        }}
      >
        increment
      </button>
    </section>
  );
}
`;

const ROUTE = `import { definePage } from '@openelement/router';
import PageProbe from '../islands/page-probe.tsx';

export default definePage(PageProbe, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return {};
  },
});
`;

const LIGHT_PAGE_ROOT = SHADOW_PAGE_ROOT.replace("root: 'shadow'", "root: 'light'");

/**
 * The unsupported composition: a component reference inside a CONDITION is
 * mount-only (the claim chunk rule forbids composition inside a block), so the
 * shadow page root emits no compiler-emitted DSD host producer. The page root
 * must keep the coded fail-closed refusal instead of rendering an empty host.
 */
const CONDITIONAL_PAGE_ROOT = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
import { ProbeBadge } from '../components/probe-badge.tsx';

export const openElement = defineIslandConfig({
  tag: '${PAGE_ROOT_TAG}',
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
});

export default function PageProbe() {
  const show = signal(true);
  return (
    <section class="page-probe">
      {show.value ? <ProbeBadge label="conditional" /> : null}
    </section>
  );
}
`;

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

let shadowApp: string;
let shadowBuild: { code: number; output: string };

let lightApp: string;
let lightBuild: { code: number; output: string };

let unsupportedApp: string;
let unsupportedBuild: { code: number; output: string };

beforeAll(async () => {
  shadowApp = await createApp('oe-page-root-shadow-');
  await write(join(shadowApp, 'app', 'components', 'probe-badge.tsx'), BADGE);
  await write(join(shadowApp, 'app', 'islands', 'page-probe.tsx'), SHADOW_PAGE_ROOT);
  await write(join(shadowApp, 'app', 'routes', 'index.tsx'), ROUTE);
  shadowBuild = await runBuild(shadowApp);

  lightApp = await createApp('oe-page-root-light-');
  await write(join(lightApp, 'app', 'components', 'probe-badge.tsx'), BADGE);
  await write(join(lightApp, 'app', 'islands', 'page-probe.tsx'), LIGHT_PAGE_ROOT);
  await write(join(lightApp, 'app', 'routes', 'index.tsx'), ROUTE);
  lightBuild = await runBuild(lightApp);

  unsupportedApp = await createApp('oe-page-root-unsupported-');
  await write(join(unsupportedApp, 'app', 'components', 'probe-badge.tsx'), BADGE);
  await write(join(unsupportedApp, 'app', 'islands', 'page-probe.tsx'), CONDITIONAL_PAGE_ROOT);
  await write(join(unsupportedApp, 'app', 'routes', 'index.tsx'), ROUTE);
  unsupportedBuild = await runBuild(unsupportedApp);
}, 180_000);

afterAll(async () => {
  for (const root of fixtureRoots) await rm(root, { recursive: true, force: true }).catch(() => {});
}, 30_000);

test('the shadow-root composing page root builds and SSR emits the composed content', async () => {
  expect(shadowBuild.code, shadowBuild.output).toBe(0);
  const distDir = join(shadowApp, 'dist');
  expect(existsSync(join(distDir, 'server', 'index.js'))).toBe(true);
  const serverMod = await importRequestTimeServer(join(distDir, 'server', 'index.js'));
  const handler = createFetchHandler({ distDir, serverMod } as never);
  const response = await handler(new Request('http://localhost/'));
  expect(response.status).toBe(200);
  const html = await response.text();
  // The generated page root is the DSD host: the compiler-emitted producer
  // (not the light class path) rendered the template.
  expect(html).toMatch(new RegExp(`<${PAGE_ROOT_TAG}\\b[^>]*\\bdata-oe-page-root=""`));
  expect(html).toContain('<template shadowrootmode="open">');
  // The imported child's content crossed the module boundary in SSR.
  expect(html).toContain('class="probe-badge"');
  expect(html).toContain('badge-0');
  // The page root's own interactive content is server-rendered too.
  expect(html).toContain('id="probe-heading"');
  expect(html).toContain('id="probe-increment"');
});

test('the shadow-root composing page root claims, updates and disposes in Chromium', async () => {
  expect(shadowBuild.code, shadowBuild.output).toBe(0);
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const distDir = join(shadowApp, 'dist');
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
        node: Node | null;
      } = { seen: false, innerHTML: '', textContent: '', mutations: 0, node: null };
      (globalThis as unknown as { __oePageRootCapture: typeof capture }).__oePageRootCapture =
        capture;
      const originalDefine = customElements.define.bind(customElements);
      customElements.define = function (name, ctor, options) {
        if (name === tag && !capture.seen) {
          const host = document.querySelector(tag);
          const shadow = host?.shadowRoot ?? null;
          if (host !== null && shadow !== null) {
            capture.seen = true;
            capture.innerHTML = shadow.innerHTML;
            capture.textContent = shadow.textContent ?? '';
            capture.node = shadow.querySelector('.probe-badge b');
            const observer = new MutationObserver((records) => {
              capture.mutations += records.length;
            });
            observer.observe(shadow, {
              attributes: true,
              characterData: true,
              childList: true,
              subtree: true,
            });
          }
        }
        return originalDefine(name, ctor, options as ElementDefinitionOptions | undefined);
      };
    }, PAGE_ROOT_TAG);
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(
      (tag) => customElements.get(tag) !== undefined && document.querySelector(tag)?.shadowRoot,
      PAGE_ROOT_TAG,
    );
    await page.waitForTimeout(200);

    const claimed = await page.evaluate((tag: string) => {
      const capture = (
        globalThis as unknown as {
          __oePageRootCapture: {
            seen: boolean;
            innerHTML: string;
            textContent: string;
            mutations: number;
            node: Node | null;
          };
        }
      ).__oePageRootCapture;
      const host = document.querySelector(tag) as HTMLElement | null;
      const shadow = host?.shadowRoot ?? null;
      return {
        capture: { ...capture, node: undefined },
        sameNode:
          capture.node !== null &&
          shadow !== null &&
          capture.node === shadow.querySelector('.probe-badge b'),
        textAfter: shadow?.textContent ?? '',
        upgraded: host !== null && host.constructor !== HTMLElement,
      };
    }, PAGE_ROOT_TAG);
    expect(claimed.capture.seen).toBe(true);
    expect(claimed.upgraded).toBe(true);
    // Claim adopts the server-rendered tree in place: zero mutations.
    expect(claimed.capture.mutations).toBe(0);
    expect(claimed.sameNode).toBe(true);
    expect(claimed.textAfter).toContain('badge-0');

    // Update: the page root's own signal write refreshes the composed child's
    // dynamic prop slot through the shipped propDeps channel.
    await page.locator(`#probe-increment`).click();
    await page.waitForFunction(() => {
      const host = document.querySelector('page-probe');
      return host?.shadowRoot?.textContent?.includes('badge-1') ?? false;
    });

    // Dispose: the generated element's teardown runs the authored onDispose,
    // which observes its own host through the compiler-passed env.
    await page.evaluate((tag: string) => {
      (document.querySelector(tag) as HTMLElement & { dispose?: () => void }).dispose?.();
    }, PAGE_ROOT_TAG);
    const disposed = await page.evaluate(
      (tag: string) => document.querySelector(tag)?.getAttribute('data-probe-disposed'),
      PAGE_ROOT_TAG,
    );
    expect(disposed).toBe('yes');
  } finally {
    await browser.close();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}, 60_000);

test('a light-root composing page root fails closed with the coded light-root refusal', () => {
  expect(lightBuild.code).not.toBe(0);
  const output = lightBuild.output;
  expect(output).toContain('[ROUTE_SCAN_ERROR] Route scan failed:');
  expect(output).toMatch(
    /page route \/ \(index\.tsx\) resolves its page component to generated element <page-probe>/,
  );
  expect(output).toContain('the component root is light');
  // No uncoded crash, no runtime PROGRAM_MISSING fallback.
  expect(output).not.toContain('PROGRAM_MISSING');
});

test('a conditional page-root composition fails closed with the coded no-producer refusal', () => {
  expect(unsupportedBuild.code).not.toBe(0);
  const output = unsupportedBuild.output;
  // A component reference inside a condition is mount-only, so the shadow leaf
  // emits no `<Name>__ssr` host producer: the page root keeps the coded
  // generated-page refusal (never an uncoded crash or an empty host).
  expect(output).toContain('[ROUTE_SCAN_ERROR] Route scan failed:');
  expect(output).toContain('the shadow leaf emitted no compiler-owned host producer');
  expect(output).not.toContain('PROGRAM_MISSING');
});

const IMPORTED_PAGE_PROPS = {
  firstLine: "import type { Input } from './input';\n",
  properties: ', properties: { label: {} }',
  component:
    'export default function Page(props: Input) { return <button>{props.label}</button>; }',
};

async function writeDeclaredPage(
  app: string,
  source: { firstLine: string; properties?: string; component: string },
): Promise<void> {
  await write(
    join(app, 'app/components/page.tsx'),
    "import { defineIslandConfig } from '@openelement/router';\n" +
      source.firstLine +
      `export const openElement = defineIslandConfig({ tag: 'diagnostic-page', root: 'shadow', hydrate: 'load'${source.properties ?? ''} });\n` +
      source.component,
  );
  await write(
    join(app, 'app/routes/index.tsx'),
    "import { definePage } from '@openelement/router';\n" +
      "import Page from '../components/page.tsx';\n" +
      "export default definePage(Page, { renderIntent: { mode: 'dynamic' }, props() { return { label: 'ready' }; } });",
  );
}

test('a declared shadow page uses imported props through production and request-time rendering', async () => {
  const app = await createApp('oe-page-root-imported-props-');
  await write(join(app, 'app/components/input.ts'), 'export interface Input { label: string }');
  await writeDeclaredPage(app, IMPORTED_PAGE_PROPS);

  const result = await runBuild(app);
  expect(result.code, result.output).toBe(0);
  const distDir = join(app, 'dist');
  const serverMod = await importRequestTimeServer(join(distDir, 'server/index.js'));
  const handler = createFetchHandler({ distDir, serverMod } as never);
  const response = await handler(new Request('http://localhost/'));
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toMatch(/<diagnostic-page\b[^>]*\bdata-oe-page-root=""/);
  const shadow = /<template shadowrootmode="open">([\s\S]*?)<\/template>/.exec(html)?.[1];
  expect(shadow).toMatch(/<button\b[^>]*>[\s\S]*?ready[\s\S]*?<\/button>/);
});

test('a declared shadow page builds with await in an async event handler', async () => {
  const app = await createApp('oe-page-root-async-event-');
  await writeDeclaredPage(app, {
    firstLine: '',
    component:
      'export default function Page() { return <button onClick={async () => { await Promise.resolve(); }}>ready</button>; }',
  });
  const result = await runBuild(app);
  expect(result.code, result.output).toBe(0);
});

test.each([
  {
    label: 'bare CustomEvent',
    firstLine: '',
    component:
      'export default function Page() { return <button onClick={() => { globalThis.dispatchEvent(new CustomEvent("ready")); }}>ready</button>; }',
    diagnostics: [{ code: 'OEC9043', line: 3, column: 95, message: 'unresolved identifier' }],
  },
  {
    label: 'await in an async function also called during setup',
    firstLine: '',
    component:
      'export default function Page() { const handle = async () => { await Promise.resolve(); }; handle(); return <button onClick={handle}>ready</button>; }',
    diagnostics: [
      {
        code: 'OEC9043',
        line: 3,
        column: 63,
        message: 'OEIR_AWAIT_OUTSIDE_ASYNC',
      },
      {
        code: 'OEC9041',
        line: 3,
        column: 91,
        message: 'ExpressionStatement',
      },
    ],
  },
  {
    label: 'a missing imported props declaration',
    ...IMPORTED_PAGE_PROPS,
    diagnostics: [
      {
        code: 'OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED',
        line: 4,
        column: 37,
        message: 'Input',
      },
    ],
  },
])(
  'a declared shadow page reports the first compiler refusal for $label',
  async ({ firstLine, properties = '', component, diagnostics }) => {
    const app = await createApp('oe-page-root-diagnostic-');
    await writeDeclaredPage(app, { firstLine, properties, component });
    const result = await runBuild(app, '--diagnostics=json');
    const reportLine = result.output.split('\n').find((line) => line.startsWith('{"format":'));
    expect(result.code, result.output).toBe(1);
    expect(reportLine, result.output).toBeDefined();
    expect(JSON.parse(reportLine!).diagnostics).toEqual([
      expect.objectContaining({ code: 'ROUTE_SCAN_ERROR' }),
      expect.objectContaining({ code: 'OE_COMPILER_DIAGNOSTICS' }),
      ...diagnostics.map(({ message, ...location }) =>
        expect.objectContaining({
          file: 'app/components/page.tsx',
          ...location,
          message: expect.stringContaining(message),
        }),
      ),
    ]);
    for (const { line, column } of diagnostics) {
      expect(result.output).toContain(`app/components/page.tsx:${line}:${column}`);
    }
    expect(result.output).not.toMatch(
      /light-no-producer|OE_ROUTE_SCAN_GENERATED_ELEMENT_PAGE_UNSUPPORTED/,
    );
  },
);
