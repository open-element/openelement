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
import ts from 'typescript';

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
import { CyclA } from './cycl-a.tsx';

export function CyclB() {
  return <section class="cycle-b"><CyclA /></section>;
}
`;

async function createFixture(): Promise<string> {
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
  await write(join(appDir, 'app', 'components', 'proof-page.tsx'), PAGE);
  await write(join(appDir, 'app', 'components', 'child.tsx'), CHILD);
  await write(join(appDir, 'app', 'islands', 'proof-card.tsx'), islandSource('compose'));
  await write(join(appDir, 'app', 'routes', 'index.tsx'), ROUTE);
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

let appDir: string;
let positiveBuild: { code: number; output: string };
let positiveIslandChunk: string;
let positiveSsr: string;

beforeAll(async () => {
  appDir = await createFixture();
  positiveBuild = await runBuild(appDir);
  expect(positiveBuild.code, `positive fixture build failed:\n${positiveBuild.output}`).toBe(0);
  positiveIslandChunk = await islandChunkBytes(appDir);
  positiveSsr = await ssrBundleText(appDir);
}, 300_000);

afterAll(async () => {
  for (const root of fixtureRoots.splice(0)) await rm(root, { recursive: true, force: true });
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

const BINDING_FIXTURES = [
  ['default', "import Child from '../components/bound-child.jsx';", ['Child']],
  [
    'local export alias',
    "import { PublicChild as Alias } from '../components/bound-child.jsx';",
    ['Alias'],
  ],
  [
    'multiple aliases and named components',
    "import Child, { PublicChild as Alias, Other } from '../components/bound-child.jsx';",
    ['Child', 'Alias', 'Other'],
  ],
] as const;

test.each(BINDING_FIXTURES)(
  'stock Router composes a %s JSX binding',
  async (_kind, importLine, tags) => {
    const project = await createFixture();
    const component = join(project, 'app/components/bound-child.jsx');
    const sideEffects = join(project, 'app/components/order.ts');
    const island = join(project, 'app/islands/proof-card.tsx');
    await write(
      component,
      `/** @jsxImportSource @openelement/element */
/** @param {{label: string}} props */
export default function OrdinaryChild(props) {
  return <p id="bound-value">{props.label}</p>;
}
export { OrdinaryChild as PublicChild };
/** @param {{label: string}} props */
export function Other(props) { return <span id="peer-value">{props.label}</span>; }
`,
    );
    await write(sideEffects, `export const order: string[] = ['before'];`);
    await write(
      island,
      `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { order } from '../components/order.ts';
${importLine}
export const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });
export default function ProofCard() {
  return <article>${tags.map((tag) => `<${tag} label={order.join('/')} />`).join('')}</article>;
}
`,
    );
    const program = ts.createProgram([component, island, sideEffects], {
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
    const result = await runBuild(project);
    expect(result.code, result.output).toBe(0);
    const server = await ssrBundleText(project);
    expect(server).toContain('bound-value');
    const client = await islandChunkBytes(project);
    expect(client).toContain('bound-value');
    for (const output of [server, client]) {
      expect(occurrences(output, 'bound-child.jsx#OrdinaryChild')).toBe(1);
      if (tags.length > 1) expect(output).toContain('peer-value');
    }
  },
  120_000,
);
