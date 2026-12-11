/** Cross-lane recipe refusals and the pure server-function consumer build.
 *
 * The successful mixed recipe routes share the CLI build, preview and Chromium
 * with recipe-module-build.test.ts through shared-recipe-crosslane-cases.ts.
 * These applications have their own roots so a refusal cannot mask another
 * failure and a client-free app proves that lane in isolation.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterAll, expect, test } from 'vitest';
import { writeRefusedRecipeRoute, writeTypedRecipeRoute } from './shared-recipe-crosslane-cases.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');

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
  const [code] = await once(build, 'close');
  return { code: code ?? -1, output };
}

afterAll(async () => {
  for (const root of fixtureRoots) await rm(root, { recursive: true, force: true }).catch(() => {});
}, 30_000);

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

test('a missing project declaration rejects the cross-file typed recipe spread', async () => {
  const recipeApp = await createApp('oe-crosslane-typed-recipe-');
  await writeTypedRecipeRoute(recipeApp, false);
  const result = await runBuild(recipeApp, '--diagnostics=json');
  expect(result.code, result.output).toBe(1);
  const report = result.output.split('\n').find((line) => line.startsWith('{"format":'));
  expect(report, result.output).toBeDefined();
  const diagnostics = JSON.parse(report!).diagnostics as Array<{ code: string }>;
  expect(
    diagnostics.filter(({ code }) => code === 'OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED'),
  ).toEqual([
    expect.objectContaining({ file: 'app/islands/probe-recipe.tsx', line: 5, column: 19 }),
  ]);
  expect(result.output).not.toContain('[3/3]');
});

test('server-function pages keep the server-lane diagnostics unchanged', async () => {
  const app = await createApp('oe-crosslane-server-diag-');
  await write(join(app, 'app/routes/index.tsx'), SERVER_SPREAD_ROUTE);
  const serverDiagnosticBuild = await runBuild(app);

  // Negative control: the recipe classification only owns the modules the
  // recipe graph names. A server-function page with a spread attribute is not a
  // recipe module, so the server lane still refuses it with its own code.
  expect(serverDiagnosticBuild.code).not.toBe(0);
  expect(serverDiagnosticBuild.output).toContain('app/routes/index.tsx:5:15 - error OEC9011');
  expect(serverDiagnosticBuild.output).toContain('spread attributes are not supported');
  expect(serverDiagnosticBuild.output).not.toContain('OEC9032');
  expect(serverDiagnosticBuild.output).not.toContain('OEIR_GENERATED_ELEMENT_RECIPE');
});

test('an unsupported recipe-child shape still refuses with the recipe-lane code', async () => {
  const app = await createApp('oe-crosslane-refused-shape-');
  await writeRefusedRecipeRoute(app);
  const refusedShapeBuild = await runBuild(app);

  // The discovery asks the recipe lane for candidates and swallows that
  // refusal (the transform is the authoritative reporter); the build still
  // fails closed with the recipe lane's coded, authored-located diagnostic.
  expect(refusedShapeBuild.code).not.toBe(0);
  expect(refusedShapeBuild.output).toContain('OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED');
  expect(refusedShapeBuild.output).toContain('it contains a condition or a list');
  expect(refusedShapeBuild.output).not.toContain('OEC9032');
  expect(refusedShapeBuild.output).not.toContain('OEC9011');
});

test('a block arrow and a composed server quote typecheck and render without a client graph', async () => {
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
  const terms = join(root, 'app/components/terms.tsx');
  const quote = join(root, 'app/quote.ts');
  const route = join(root, 'app/routes/quote.tsx');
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
  const program = ts.createProgram([authored, terms, quote, route], {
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
  const quoteHtml = await readFile(join(root, 'dist/quote/index.html'), 'utf8');
  expect(quoteHtml).toContain('<p>Total: 25</p>');
  expect(quoteHtml).toContain('<h2>Terms</h2><p>Notebook ships in five business days.</p>');
  expect(quoteHtml).not.toMatch(/<script\b|modulepreload|data-open-island-prefetch/);
}, 120_000);
