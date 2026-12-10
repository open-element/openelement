/**
 * ADR-0185 D-1/D-2/D-5/D-6 — cross-module component recipes through the REAL
 * Router build (PR2 B4).
 *
 * A temporary fixture app OUTSIDE this repository is built through the real
 * Router CLI build in a plain Node child process (the harness `island-style-build`
 * and `external-consumer-build` use). The fixture is a normal site: a generated
 * shadow page renders a generated light island, and the island imports a child
 * function component from `app/components/child.tsx`.
 *
 * Pinned here (the B4 router half):
 * - the stock Router build (which supplies no compiler facts by hand) now
 *   composes the imported component: the child module is compiled as a
 *   content-only recipe module once, the island imports its frozen entry once,
 *   and the child's content is present in BOTH emitted graphs;
 * - a module reachable from the island that merely READS something from the
 *   component module (a value import, no JSX composition) does NOT turn it into a
 *   recipe module: no frozen entry is emitted for it;
 * - a cross-module cycle is refused with the coded, authored-located diagnostic
 *   naming both the module/line and the cycle chain.
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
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
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Browser } from 'playwright';
import ts from 'typescript';
import { serveFetch } from '../src/internal/node-http.ts';
import { createFetchHandler, importRequestTimeServer } from '../src/vite/internal/static-serve.ts';
import type { BrowserEntryGraphArtifact } from '../src/vite/internal/browser-entry-graph-artifact.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');
const CHILD_IDENTITY = 'app/components/child.tsx#Child';

async function write(joinPath: string, content: string): Promise<void> {
  await mkdir(joinPath.slice(0, joinPath.lastIndexOf('/')), { recursive: true });
  await writeFile(joinPath, content, 'utf8');
}

const PAGE = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'proof-page', root: 'shadow' });

export default function ProofPage() {
  return <div class="page"><proof-card></proof-card></div>;
}
`;

const ROUTE = `import { definePage } from '@openelement/router';
import ProofPage from '../components/proof-page.tsx';

export default definePage(ProofPage, {
  renderIntent: { mode: 'dynamic' },
  props() { return {}; },
});
`;

const CHILD = `/** @jsxImportSource @openelement/element */
export const childName = 'child-value';
export function Child(props: { label: string }) {
  return <p class="child-label">{props.label}</p>;
}
`;

/** The island that composes the child (positive) or only reads a value (negative). */
function islandSource(mode: 'compose' | 'value' | 'cycle'): string {
  const importLine =
    mode === 'compose'
      ? "import { Child } from '../components/child.tsx';"
      : mode === 'value'
        ? "import { childName } from '../components/child.tsx';"
        : "import { CyclA } from '../components/cycl-a.tsx';";
  const body =
    mode === 'compose'
      ? '<article class="proof-card"><Child label="from-parent" /></article>'
      : mode === 'value'
        ? '<article class="proof-card">{childName}</article>'
        : '<article class="proof-card"><CyclA /></article>';
  return `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
${importLine}

export const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });

export default function ProofCard() {
  return ${body};
}
`;
}

const CYCLE_A = `/** @jsxImportSource @openelement/element */
import { CyclB } from './cycl-b.tsx';

export function CyclA() {
  return <section class="cycle-a"><CyclB /></section>;
}
`;

const CYCLE_B = `/** @jsxImportSource @openelement/element */
import { ThroughBarrel as CyclA } from './cycle-barrel.ts';

export function CyclB() {
  return <section class="cycle-b"><CyclA /></section>;
}
`;

async function createFixture(seed = true): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'oe-recipe-build-'));
  // Node resolution answers realpaths, so every fixture path must be a real
  // path (macOS /var → /private/var).
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDir = join(root, 'app');
  await write(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'oe-recipe-build', private: true, type: 'module' }),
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
  if (seed) {
    await write(join(appDir, 'app', 'components', 'proof-page.tsx'), PAGE);
    await write(join(appDir, 'app', 'components', 'child.tsx'), CHILD);
    await write(join(appDir, 'app', 'islands', 'proof-card.tsx'), islandSource('compose'));
    await write(join(appDir, 'app', 'routes', 'index.tsx'), ROUTE);
  }
  // pnpm-style symlinks to the workspace packages (the layout a consumer has).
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
  return appDir;
}

async function runBuild(appDir: string): Promise<{ code: number; output: string }> {
  const build = spawn(process.execPath, [ROUTER_BUILD_CLI], { cwd: appDir });
  let output = '';
  build.stdout.on('data', (chunk) => (output += chunk));
  build.stderr.on('data', (chunk) => (output += chunk));
  const code = await new Promise<number>((resolve) => build.on('exit', (c) => resolve(c ?? -1)));
  return { code, output };
}

/** The emitted client island chunks' concatenated bytes (dev-readable markers). */
async function islandChunkBytes(appDir: string): Promise<string> {
  const islandsDir = join(appDir, 'dist', 'client', 'islands');
  const files = (await readdir(islandsDir)).filter(
    (file) => file.startsWith('island-proof-card-') && file.endsWith('.js'),
  );
  expect(files.length, 'exactly one island chunk').toBe(1);
  return readFile(join(islandsDir, files[0]!), 'utf8');
}

/** The emitted SSR bundle text (dynamic route: the build keeps dist/server). */
function ssrBundleText(appDir: string): Promise<string> {
  return readFile(join(appDir, 'dist', 'server', 'entry.js'), 'utf8');
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const fixtureRoots: string[] = [];
const bindingBrowsers: Browser[] = [];

let appDir: string;
let positiveBuild: { code: number; output: string };
let positiveIslandChunk: string;
let positiveSsr: string;

beforeAll(async () => {
  appDir = await createFixture();
  const islandsDir = join(appDir, 'app', 'islands');
  await write(join(islandsDir, 'proof-card.css'), '.proof-card { color: #0b1621; }');
  await write(
    join(islandsDir, 'proof-card.tsx'),
    islandSource('compose').replace("root: 'light'", "root: 'light', styles: ['./proof-card.css']"),
  );
  await write(join(islandsDir, 'plain-card.css'), '.plain-card { color: #304050; }');
  await write(
    join(islandsDir, 'plain-card.tsx'),
    `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'plain-card', hydrate: 'load', ssr: true, root: 'light', styles: ['./plain-card.css'],
});
export default function PlainCard() {
  return <article class="plain-card">plain control</article>;
}
`,
  );
  await write(
    join(appDir, 'app', 'routes', 'index.tsx'),
    `import { definePage } from '@openelement/router';
export function ProofPage() {
  return <main><proof-card></proof-card><plain-card></plain-card></main>;
}
export default definePage(ProofPage, { renderIntent: { mode: 'dynamic' } });
`,
  );
  positiveBuild = await runBuild(appDir);
  expect(positiveBuild.code, `positive fixture build failed:\n${positiveBuild.output}`).toBe(0);
  positiveIslandChunk = await islandChunkBytes(appDir);
  positiveSsr = await ssrBundleText(appDir);
  await buildBindingMatrix();
}, 300_000);

afterAll(async () => {
  try {
    await Promise.all(bindingBrowsers.map((browser) => browser.close()));
  } finally {
    if (bindingPreview) {
      const preview = bindingPreview;
      await new Promise<void>((resolve) => preview.close(() => resolve()));
    }
    for (const root of fixtureRoots.splice(0)) await rm(root, { recursive: true, force: true });
  }
});

test('stock Router build composes an imported child component into both graphs', () => {
  // The stock build supplies no compiler facts by hand: the Router's own
  // buildStart recipe-graph scan does, so the positive build above already
  // proves the wiring end to end (an unresolved tag fails the build closed).
  // ONE child identity in each graph = one compiled recipe module / one frozen
  // entry, never one copy per reference or per graph.
  expect(occurrences(positiveIslandChunk, CHILD_IDENTITY)).toBe(1);
  expect(occurrences(positiveSsr, CHILD_IDENTITY)).toBe(1);
  // The child's content rode the parent's mount/claim/SSR call sites.
  expect(positiveIslandChunk).toContain('child-label');
  expect(positiveIslandChunk).toContain('from-parent');
  expect(positiveSsr).toContain('child-label');
  expect(positiveSsr).toContain('from-parent');
  // The SSR bundle is unminified: the frozen entry + its three phases are
  // visible, so this is the emitted recipe module, not an inlined expansion.
  expect(positiveSsr).toContain('var __oe_component_Child = Object.freeze({');
  expect(positiveSsr).toContain('__oe_component_Child.mount(');
  expect(positiveSsr).toContain('__oe_component_Child.claim(');
  expect(positiveSsr).toContain('__oe_component_Child.ssr(');
});

test('request-time HTML links the composed and plain light islands’ own styles once', async () => {
  const distDir = join(appDir, 'dist');
  const assetsDir = join(distDir, 'client', 'assets');
  const files = (await readdir(assetsDir)).filter((file) => file.endsWith('.css')).sort();
  const sheets = (
    await Promise.all(files.map((file) => readFile(join(assetsDir, file), 'utf8')))
  ).map((css) => css.replace(/\s+/gu, ''));
  expect(sheets).toHaveLength(2);
  expect(sheets).toEqual(
    expect.arrayContaining([
      expect.stringContaining('@scope(proof-card){.proof-card{color:#0b1621}'),
      expect.stringContaining('@scope(plain-card){.plain-card{color:#304050}'),
    ]),
  );
  const hrefs = files.map((file) => `/client/assets/${file}`);
  const { clientAssets } = await import(
    pathToFileURL(join(distDir, 'server/client-assets.js')).href
  );
  expect(clientAssets.styles).toEqual(hrefs);

  const serverMod = await importRequestTimeServer(join(distDir, 'server', 'index.js'));
  const handler = createFetchHandler({ distDir, serverMod });
  const server = serveFetch({ hostname: '127.0.0.1', port: 0, handler });
  try {
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('No loopback address');
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    expect(response.status).toBe(200);
    const html = await response.text();
    const proofCard = html.match(
      /<proof-card\b[^>]*data-oe-light[^>]*>[\s\S]*?<\/proof-card>/,
    )?.[0];
    expect(proofCard).toContain('class="child-label"');
    expect(proofCard).toContain('from-parent');
    expect(html).toContain('<article class="plain-card">plain control</article>');
    const head = html.split('</head>')[0]!;
    const styles = [
      ...head.matchAll(/<link rel="stylesheet" href="([^"]+)" data-oe-static-styles/g),
    ]
      .map((match) => match[1])
      .sort();
    expect(styles).toEqual(hrefs);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('negative: a value read from the component module does not make it a recipe module', async () => {
  await write(join(appDir, 'app', 'islands', 'proof-card.tsx'), islandSource('value'));
  const build = await runBuild(appDir);
  expect(build.code, `value-import fixture build failed:\n${build.output}`).toBe(0);
  const islandChunk = await islandChunkBytes(appDir);
  const ssr = await ssrBundleText(appDir);
  // No frozen recipe entry and no recipe identity: the module was compiled by
  // the ordinary lane, never admitted as a cross-module component recipe.
  for (const emitted of [islandChunk, ssr]) {
    expect(emitted).not.toContain(CHILD_IDENTITY);
    expect(emitted).not.toContain('__oe_component_Child');
  }
  // The value itself still crossed the module edge (the import is real).
  expect(ssr).toContain('child-value');
});

test('cycle: refused with the coded diagnostic at the authored import', async () => {
  await write(join(appDir, 'app', 'components', 'cycl-a.tsx'), CYCLE_A);
  await write(join(appDir, 'app', 'components', 'cycl-b.tsx'), CYCLE_B);
  await write(
    join(appDir, 'app', 'components', 'cycle-barrel.ts'),
    "export { CyclA as ThroughBarrel } from './cycl-a.tsx';",
  );

  await write(join(appDir, 'app', 'islands', 'proof-card.tsx'), islandSource('cycle'));
  const build = await runBuild(appDir);
  expect(build.code).not.toBe(0);
  expect(build.output).toContain('OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE');
  // Authored location: the consumer-side import that contributes the edge.
  expect(build.output).toMatch(/components\/cycl-a\.tsx:2/);
  expect(build.output).toContain('components/cycl-a.tsx -> app/components/cycl-b.tsx');
  // No half-built graph shipped: the client build failed before emitting a
  // bundle for the cyclic shape.
  expect(build.output).toContain('FAILED');
});

interface BindingFixture {
  name: string;
  slug: string;
  importLine: string;
  tags: readonly string[];
  component?: 'nested' | 'hybrid' | 'anonymous-function' | 'anonymous-arrow';
  barrel?:
    | 're-export'
    | 'named-import'
    | 'default-import'
    | 'assignment'
    | 'distinct-star'
    | 'nested-star'
    | 'repeat-star'
    | 'shared-star'
    | 'star-cycle'
    | 'star-override'
    | 'star';
  rawValueUse?: boolean;
  browserOrder?: string;
}

const DEFAULT_CHILD = "import Child from '../components/bound-child.jsx';";
const BARREL_ALIAS = "import { BarrelChild as Alias } from '../components/barrel.ts';";
const DEFAULT_BARREL = "import Alias from '../components/barrel.ts';";
const ORDINARY_ORDER = 'before/after';
const BARREL_ORDER = 'before/inner/barrel/after';
const UNRELATED_ORDER = 'before/inner/unrelated/barrel/after';

const BARREL_FIXTURES = [
  ['re-export', 'a named barrel re-export', BARREL_ORDER],
  ['named-import', 'an import then re-export', BARREL_ORDER],
  ['default-import', 'a default import then re-export', BARREL_ORDER],
  ['assignment', 'a default assignment re-export', BARREL_ORDER],
  ['distinct-star', 'distinct star re-exports', UNRELATED_ORDER],
  ['nested-star', 'nested distinct star re-exports', UNRELATED_ORDER],
  ['repeat-star', 'repeated identical star re-exports', UNRELATED_ORDER],
  ['shared-star', 'star re-exports meeting at one binding', BARREL_ORDER],
  ['star-cycle', 'star re-exports with a back edge', BARREL_ORDER],
  ['star-override', 'a named export overriding competing star re-exports', BARREL_ORDER],
  ['star', 'a star re-export', BARREL_ORDER],
] as const;

const RAW_FORWARDS = ['named-import', 'default-import', 'assignment'] as const;

const BINDING_FIXTURES: readonly BindingFixture[] = [
  { name: 'a default import', slug: 'default', importLine: DEFAULT_CHILD, tags: ['Child'] },
  {
    name: 'a local export alias',
    slug: 'local-alias',
    importLine: "import { PublicChild as Alias } from '../components/bound-child.jsx';",
    tags: ['Alias'],
  },
  {
    name: 'multiple aliases and named components',
    slug: 'multiple-aliases',
    importLine:
      "import Child, { PublicChild as Alias, Other } from '../components/bound-child.jsx';",
    tags: ['Child', 'Alias', 'Other'],
  },
  {
    name: 'deep mixed composition',
    slug: 'nested',
    importLine: DEFAULT_CHILD,
    tags: ['Child'],
    component: 'nested',
    browserOrder: ORDINARY_ORDER,
  },
  {
    name: 'a local component and re-export',
    slug: 'hybrid',
    importLine: "import { Forward as Alias, Hybrid } from '../components/hybrid.tsx';",
    tags: ['Alias', 'Hybrid'],
    component: 'hybrid',
    browserOrder: ORDINARY_ORDER,
  },
  {
    name: 'an anonymous default function',
    slug: 'anonymous-function',
    importLine: DEFAULT_CHILD,
    tags: ['Child'],
    component: 'anonymous-function',
    browserOrder: ORDINARY_ORDER,
  },
  {
    name: 'an anonymous default arrow',
    slug: 'anonymous-arrow',
    importLine: "import { default as Alias } from '../components/bound-child.tsx';",
    tags: ['Alias'],
    component: 'anonymous-arrow',
    browserOrder: ORDINARY_ORDER,
  },
  ...BARREL_FIXTURES.map(([barrel, name, browserOrder]) => ({
    name,
    slug: barrel,
    importLine: barrel === 'assignment' ? DEFAULT_BARREL : BARREL_ALIAS,
    tags: ['Alias'],
    barrel,
    browserOrder,
  })),
  ...RAW_FORWARDS.map((barrel) => ({
    name: `raw value use after forwarding by ${barrel}`,
    slug: `${barrel}-raw`,
    importLine: barrel === 'assignment' ? DEFAULT_BARREL : BARREL_ALIAS,
    tags: ['Alias'],
    barrel,
    rawValueUse: true,
  })),
];

async function writeBinding(
  project: string,
  fixture: BindingFixture,
): Promise<{ inputs: string[]; identity: string; tag: string }> {
  const { importLine, tags, component: componentKind, barrel: variant } = fixture;
  const arrow = componentKind === 'anonymous-arrow';
  const anonymous = arrow || componentKind === 'anonymous-function';
  const distinctStars =
    variant === 'distinct-star' || variant === 'nested-star' || variant === 'repeat-star';
  const sharedStar = variant === 'shared-star';
  const starCycle = variant === 'star-cycle';
  const starOverride = variant === 'star-override';
  const star = variant === 'star' || distinctStars || sharedStar || starCycle || starOverride;
  const extraStar =
    variant === 'nested-star' ? 'unrelated-barrel' : distinctStars ? 'unrelated' : 'shared';
  const assignment = variant === 'assignment';
  const defaultImport = variant === 'default-import' || assignment;
  const viaImport = variant === 'named-import' || defaultImport;
  const barreled = variant !== undefined;
  const deep = componentKind === 'nested';
  const hybrid = componentKind === 'hybrid';

  const suffix = fixture.rawValueUse ? '' : `/${fixture.slug}`;
  const componentDir = join(project, `app/components${suffix}`);
  const componentImport = `../components${suffix}/`;
  const childFile = arrow ? 'bound-child.tsx' : 'bound-child.jsx';
  const component = join(componentDir, childFile);
  const barrel = join(componentDir, 'barrel.ts');
  const inner = join(componentDir, 'inner.ts');
  const after = join(componentDir, 'after.ts');
  const hybridFile = join(componentDir, 'hybrid.tsx');
  const downstream = join(componentDir, 'downstream.tsx');
  const sideEffects = join(componentDir, 'order.ts');
  const tag = fixture.rawValueUse ? 'proof-card' : `proof-${fixture.slug}`;
  const island = join(project, 'app/islands', `${tag}.tsx`);
  await write(
    component,
    anonymous
      ? `/** @jsxImportSource @openelement/element */
  ${
    arrow
      ? 'export default (props: { label: string }) => <p id="bound-value">{props.label}</p>;'
      : '/** @param {{label: string}} props */\nexport default function (props) { return <p id="bound-value">{props.label}</p>; }'
  }
  `
      : `/** @jsxImportSource @openelement/element */
  ${deep ? "import Deeper from './downstream.tsx';" : ''}
  /** @param {{label: string}} props */
  export default function OrdinaryChild(props) {
    return ${deep ? '<section id="depth-1"><Local label={props.label} /></section>' : '<p id="bound-value">{props.label}</p>'};
  }
  export { OrdinaryChild as PublicChild };
  /** @param {{label: string}} props */
  export function Other(props) { return <span id="peer-value">{props.label}</span>; }
  ${
    deep
      ? `
  /** @param {{label: string}} props */
  function Local(props) { return <section id="depth-2"><Deeper label={props.label}/></section>; }
  `
      : ''
  }
  `,
  );
  if (deep)
    await write(
      downstream,
      `/** @jsxImportSource @openelement/element */
  export default function Deeper(props: { label: string }) {
    return <section id="depth-3"><Middle label={props.label} /></section>;
  }
  function Middle(props: { label: string }) {
    return <section id="depth-4"><Leaf label={props.label} /></section>;
  }
  function Leaf(props: { label: string }) {
    return <section id="depth-5"><p id="bound-value">{props.label}</p><Badge /><Badge key="keyed" /></section>;
  }
  function Badge() { return <em>Mounted</em>; }
  `,
    );
  if (hybrid)
    await write(
      hybridFile,
      `/** @jsxImportSource @openelement/element */
  export { default as Forward } from './bound-child.jsx';
  export function Hybrid(props: { label: string }) {
    return <span id="peer-value">{props.label}</span>;
  }
  `,
    );
  const ordinaryValue = join(componentDir, 'ordinary-value.ts');
  await write(
    sideEffects,
    `export const order: string[] = ['before'];
  export let revision = 'after';
  export function mutateRevision() { revision = 'late'; }`,
  );
  if (assignment) {
    await write(ordinaryValue, `import { revision } from './order.ts';\nexport default revision;`);
  }
  await write(
    inner,
    `import { order } from './order.ts';
  export { default${defaultImport ? '' : ` as ${star ? 'BarrelChild' : 'InnerChild'}`} } from './${childFile}';
  order.push('inner');
  export const labelForValueConsumer = 'after';
  `,
  );
  if (sharedStar || starCycle || starOverride) {
    const extra = starCycle
      ? "export * from './barrel.ts';"
      : starOverride
        ? 'export const BarrelChild = false;'
        : "export * from './inner.ts';";
    await write(join(componentDir, 'shared.ts'), extra);
  }
  if (variant === 'nested-star') {
    await write(join(componentDir, 'unrelated-barrel.ts'), "export * from './unrelated.ts';");
  }
  if (distinctStars) {
    await write(
      join(componentDir, 'unrelated.ts'),
      `import { order } from './order.ts';
  order.push('unrelated');
  export const unrelated = true;
  export default function BarrelChild() { return false; }`,
    );
  }
  await write(
    barrel,
    `import { order } from './order.ts';
  ${
    star
      ? [
          ...(starCycle || sharedStar ? ["export * from './shared.ts';"] : []),
          "export * from './inner.ts';",
          ...(distinctStars || starOverride ? [`export * from './${extraStar}.ts';`] : []),
          ...(variant === 'repeat-star' ? ["export * from './inner.ts';"] : []),
          ...(starOverride ? ["export { BarrelChild } from './inner.ts';"] : []),
        ].join('\n')
      : assignment
        ? "import LocalChild, { labelForValueConsumer } from './inner.ts';\nexport default LocalChild;\nexport { labelForValueConsumer };"
        : defaultImport
          ? "import LocalChild, { labelForValueConsumer } from './inner.ts';\nexport { LocalChild as BarrelChild, labelForValueConsumer };"
          : viaImport
            ? "import { InnerChild as LocalChild, labelForValueConsumer } from './inner.ts';\nexport { LocalChild as BarrelChild, labelForValueConsumer };"
            : "export { InnerChild as BarrelChild } from './inner.ts';"
  }
  order.push(({ LocalChild: 'barrel' }).LocalChild);
${fixture.rawValueUse ? 'export const kind = typeof LocalChild;' : ''}
  ${star || viaImport ? '' : "export const labelForValueConsumer = 'after';"}
  `,
  );
  await write(
    after,
    `import { order } from './order.ts';
  ${barreled ? "import { labelForValueConsumer } from './barrel.ts';" : ''}
  ${assignment ? "import snapshot from './ordinary-value.ts'; import { mutateRevision } from './order.ts'; mutateRevision(); if (snapshot !== labelForValueConsumer) throw new Error('ordinary default snapshot changed');" : ''}
  order.push(${barreled ? 'labelForValueConsumer' : "'after'"});
  export function readOrder() { return order.join('/'); }
  `,
  );
  await write(
    island,
    `/** @jsxImportSource @openelement/element */
  import { defineIslandConfig } from '@openelement/router';
${importLine.replace('../components/', componentImport)}
import { readOrder } from '${componentImport}after.ts';
  export const openElement = defineIslandConfig({
    tag: '${tag}', hydrate: 'load', ssr: true, root: 'light', properties: { suffix: { default: '' } },
  });
  export default function ProofCard(props: { suffix: string }) {
    return <article>${tags.map((tag) => `<${tag} label={readOrder() + props.suffix} />`).join('')}</article>;
  }
  `,
  );

  if (!fixture.rawValueUse) {
    const pageTag = `page-${fixture.slug}`;
    await write(
      join(componentDir, 'proof-page.tsx'),
      PAGE.replaceAll('proof-page', pageTag).replaceAll('proof-card', tag),
    );
    await write(
      join(project, 'app/routes', `${fixture.slug}.tsx`),
      ROUTE.replace('../components/', `../components/${fixture.slug}/`),
    );
  }
  return {
    inputs: [component, island, sideEffects, barrel, inner, after],
    identity: `app/components${suffix}/${childFile}#${anonymous ? 'default' : 'OrdinaryChild'}`,
    tag,
  };
}

function typecheckBindings(inputs: string[]): void {
  const program = ts.createProgram(inputs, {
    allowJs: true,
    checkJs: true,
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@openelement/element',
    types: [],
    skipLibCheck: true,
  });
  expect(
    ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
  ).toEqual([]);
}

let bindingDist: string;
let bindingServerText: string;
let bindingGraph: BrowserEntryGraphArtifact;
let bindingHandler: ReturnType<typeof createFetchHandler>;
let bindingPreview: ReturnType<typeof serveFetch> | undefined;
const bindingOutputs = new Map<string, Awaited<ReturnType<typeof writeBinding>>>();

async function buildBindingMatrix(): Promise<void> {
  const bindingProject = await createFixture(false);
  for (const fixture of BINDING_FIXTURES.filter(({ rawValueUse }) => !rawValueUse)) {
    bindingOutputs.set(fixture.slug, await writeBinding(bindingProject, fixture));
  }
  typecheckBindings([...bindingOutputs.values()].flatMap(({ inputs }) => inputs));
  const result = await runBuild(bindingProject);
  expect(result.code, result.output).toBe(0);
  bindingServerText = await ssrBundleText(bindingProject);
  bindingDist = join(bindingProject, 'dist');
  bindingGraph = JSON.parse(
    await readFile(join(bindingDist, 'client/.vite/oe-browser-entry-graph.json'), 'utf8'),
  ) as BrowserEntryGraphArtifact;
  const serverMod = await importRequestTimeServer(join(bindingDist, 'server/index.js'));
  bindingHandler = createFetchHandler({ distDir: bindingDist, serverMod });
}

test.each(BINDING_FIXTURES.filter(({ rawValueUse }) => !rawValueUse))(
  'stock Router composes $name',
  async ({ browserOrder, component, slug, tags }) => {
    const { identity, tag } = bindingOutputs.get(slug)!;
    const entries = bindingGraph.islands.filter((entry) => entry.tag === tag);
    expect(entries, `one client island chunk for ${tag}`).toHaveLength(1);
    const chunkFile = entries[0]!.chunkFile;
    const client = await readFile(join(bindingDist, 'client', chunkFile), 'utf8');
    for (const output of [bindingServerText, client]) {
      expect(output).toContain('bound-value');
      expect(occurrences(output, identity)).toBe(1);
      if (tags.length > 1) expect(output).toContain('peer-value');
    }
    const path = `/${slug}`;
    const snapshot = await bindingHandler(new Request(`http://localhost${path}`));
    expect(snapshot.status).toBe(200);
    const markup = await snapshot.text();
    expect(markup).toContain('id="bound-value"');
    if (tags.length > 1) expect(markup).toContain('id="peer-value"');

    if (browserOrder !== undefined) {
      expect(markup).toContain(browserOrder);
      await verifyBindingInBrowsers(
        path,
        tag,
        chunkFile,
        browserOrder,
        component === 'hybrid',
        component === 'nested',
      );
    }
  },
  120_000,
);

test.each(BINDING_FIXTURES.filter(({ rawValueUse }) => rawValueUse))(
  'stock Router refuses $name',
  async (fixture) => {
    const project = await createFixture();
    const { inputs } = await writeBinding(project, fixture);
    typecheckBindings(inputs);
    const result = await runBuild(project);
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(
      fixture.barrel === 'assignment'
        ? /barrel\.ts:6:28 - OEIR_LEAF_UNSUPPORTED_COMPONENT/
        : /barrel\.ts:5:28 - OEIR_LEAF_UNSUPPORTED_COMPONENT/,
    );
    expect(result.output).toContain(
      "forwarded component 'LocalChild' can be used in JSX or re-exported",
    );
  },
  120_000,
);

test.each([
  ['competing ordinary export', 'other.ts', 'export const Child = 1;'],
  ['competing namespace export', 'other.ts', 'export namespace Child { export const value = 1; }'],
  ['unresolved arm', 'missing.ts', ''],
  ['CommonJS arm', 'other.cjs', 'module.exports = { Child: 1 };'],
  ['nested unresolved arm', 'incomplete.ts', "export * from './missing.ts';"],
  ['nested query arm', 'raw.ts', "export * from './child.tsx?raw';"],
  ['nested resolver-supplied query arm', 'raw.ts', "export * from 'raw-child';"],
  ['sole opaque arm', 'raw.ts', "export * from './child.tsx?raw';"],
  ['query behind a named re-export', 'raw.ts', "export { Child } from './child.tsx?raw';"],
])(
  'multiple star re-exports refuse a %s',
  async (_kind, filename, source) => {
    const project = await createFixture();
    await write(join(project, 'app/components/child.tsx'), CHILD);
    if (source) await write(join(project, 'app/components', filename), source);
    if (_kind === 'nested resolver-supplied query arm') {
      await configureRawAlias(project, 'raw-child', 'child.tsx');
    }
    const besideAbsent = _kind === 'sole opaque arm' || _kind === 'query behind a named re-export';
    if (besideAbsent) {
      await write(join(project, 'app/components/unrelated.ts'), 'export const unrelated = true;');
    }
    await write(
      join(project, 'app/components/barrel.ts'),
      `export * from './${besideAbsent ? 'unrelated.ts' : 'child.tsx'}';
export * from './${filename}';`,
    );
    await write(
      join(project, 'app/islands/proof-card.tsx'),
      islandSource('compose').replace('../components/child.tsx', '../components/barrel.ts'),
    );
    const result = await runBuild(project);
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(
      /app\/islands\/proof-card\.tsx:8:38 - error OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED/,
    );
  },
  120_000,
);

async function configureRawAlias(project: string, alias: string, filename: string): Promise<void> {
  const config = join(project, 'vite.config.ts');
  const vite = await readFile(config, 'utf8');
  const aliases = { [alias]: join(project, 'app/components', filename) + '?raw' };
  await write(
    config,
    vite.replace(
      'plugins: [openElement()]',
      `plugins: [openElement()], resolve: { alias: ${JSON.stringify(aliases)} }`,
    ),
  );
}

test.each([
  ['the island import', '../components/barrel.ts?raw', false],
  ['a resolver-supplied island import', 'raw-barrel', false],
  ['an upstream named re-export', '../components/entry.ts', false],
  ['the island import alongside a normal import', '../components/barrel.ts?raw', true],
])(
  'multiple star re-exports refuse a query on %s',
  async (_kind, importPath, otherConsumer) => {
    const project = await createFixture();
    await write(join(project, 'app/components/unrelated.ts'), 'export const unrelated = true;');
    await write(join(project, 'app/components/nested.ts'), "export * from './unrelated.ts';");
    await write(
      join(project, 'app/components/barrel.ts'),
      "export * from './child.tsx';\nexport * from './nested.ts';",
    );
    await write(
      join(project, 'app/components/entry.ts'),
      "export { Child } from './barrel.ts?raw';",
    );
    if (importPath === 'raw-barrel') await configureRawAlias(project, importPath, 'barrel.ts');
    let island = islandSource('compose').replace('../components/child.tsx', importPath);
    if (otherConsumer) {
      island = island
        .replace(
          'export const openElement',
          "import { Child as UsualChild } from '../components/barrel.ts';\nexport const openElement",
        )
        .replace('</article>', '<UsualChild label="ordinary" /></article>');
    }
    await write(join(project, 'app/islands/proof-card.tsx'), island);
    const result = await runBuild(project);
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(
      /app\/islands\/proof-card\.tsx:[89]:38 - error OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED/,
    );
  },
  120_000,
);

async function verifyBindingInBrowsers(
  path: string,
  tag: string,
  chunkFile: string,
  text: string,
  peer = false,
  deep = false,
): Promise<void> {
  if (!bindingPreview) {
    bindingPreview = serveFetch({ hostname: '127.0.0.1', port: 0, handler: bindingHandler });
    await once(bindingPreview, 'listening');
  }
  const address = bindingPreview.address();
  if (address === null || typeof address === 'string') throw new Error('No loopback address');
  if (bindingBrowsers.length === 0) {
    const { chromium, firefox, webkit } = await import('playwright');
    const engines =
      process.env.OE_BROWSER_MATRIX === 'full' ? [chromium, firefox, webkit] : [chromium];
    for (const engine of engines) bindingBrowsers.push(await engine.launch());
  }
  for (const browser of bindingBrowsers) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const location = `http://127.0.0.1:${address.port}${path}`;
      const release = Promise.withResolvers<void>();
      let intercepted = false;
      await page.route(`**/client/${chunkFile}`, async (route) => {
        intercepted = true;
        await release.promise;
        await route.continue();
      });
      try {
        await page.goto(location, { waitUntil: 'commit' });
        await expect.poll(() => intercepted, { timeout: 5_000 }).toBe(true);
        expect(await page.evaluate((name) => customElements.get(name) === undefined, tag)).toBe(
          true,
        );
        const output = page.locator('#bound-value');
        const before = await output.elementHandle();
        expect(await before!.textContent()).toBe(text);
        release.resolve();
        await page.waitForFunction((name) => customElements.get(name) !== undefined, tag);
        expect(await output.evaluate((node, original) => node === original, before)).toBe(true);
        const island = page.locator(tag);
        await island.evaluate((host) => {
          (host as HTMLElement & { suffix: string }).suffix = '/updated';
        });
        await expect.poll(() => output.textContent()).toBe(`${text}/updated`);
        expect(await output.evaluate((node, original) => node === original, before)).toBe(true);
        if (peer) expect(await page.locator('#peer-value').textContent()).toBe(`${text}/updated`);
        if (deep)
          expect(await page.locator('#depth-5 em').allTextContents()).toEqual([
            'Mounted',
            'Mounted',
          ]);
        const fresh = await island.evaluate((host) => {
          const mounted = document.createElement(host.localName);
          const old = host.querySelector('#bound-value');
          host.replaceWith(mounted);
          return { originalDetached: !old?.isConnected, freshText: mounted.textContent };
        });
        expect(fresh).toEqual({
          originalDetached: true,
          freshText: peer ? text + text : deep ? text + 'MountedMounted' : text,
        });
        expect(errors).toEqual([]);
      } finally {
        release.resolve();
      }
    } finally {
      await context.close();
    }
  }
}

test('stock Router prerenders a server-only quote with an ordinary default component import', async () => {
  const project = await createFixture();
  await rm(join(project, 'app/islands'), { recursive: true });
  await rm(join(project, 'app/components/proof-page.tsx'));
  const terms = join(project, 'app/components/terms.tsx');
  const quote = join(project, 'app/quote.ts');
  const route = join(project, 'app/routes/index.tsx');
  await write(
    terms,
    `
export default function Terms(props: { product: string }) {
  return <section><h2>Terms</h2><p>{props.product} ships in five business days.</p></section>;
}
`,
  );
  await write(
    quote,
    `
export const unitPrice = 25;
export function calculate(price: number, quantity: number): number {
  return price * quantity;
}
`,
  );
  await write(
    route,
    `
import { definePage } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export function loader() { return { product: 'Notebook', price: unitPrice, quantity: 1 }; }
export function Page(props: { product: string; price: number; quantity: number }) {
  if (props.quantity < 1) return <main><h1>Invalid quote</h1></main>;
  const total = calculate(props.price, props.quantity);
  return <main><h1>Read-only quote</h1><p>{props.product}</p><p>Total: {total}</p><Terms product={props.product} /></main>;
}
export default definePage(Page);
`,
  );
  const program = ts.createProgram([terms, quote, route], {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@openelement/element',
    types: [],
    skipLibCheck: true,
  });
  expect(
    ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
  ).toEqual([]);
  const result = await runBuild(project);
  expect(result.code, result.output).toBe(0);
  const html = await readFile(join(project, 'dist/index.html'), 'utf8');
  expect(html).toContain('<p>Total: 25</p>');
  expect(html).toContain('<h2>Terms</h2><p>Notebook ships in five business days.</p>');
  expect(html).not.toMatch(/<script\b|modulepreload|data-open-island-prefetch/);
}, 120_000);
