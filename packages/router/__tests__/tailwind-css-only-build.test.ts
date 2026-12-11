/**
 * @openelement/router — a CSS-only client build with Tailwind enabled (alpha15
 * S lane, defect D).
 *
 * The defect this pins: a native app with no admitted client islands and no
 * `data-open-enhance` forms whose Tailwind entry is enabled generated the
 * island-free CSS-only entry (the document stylesheet is its only import), yet
 * the client build's element-runtime chunk guard still demanded a runtime
 * chunk — the guard keyed off the style-only flag, which explicitly excluded
 * Tailwind. The build failed closed on
 * `OE_CLIENT_BUILD_ELEMENT_RUNTIME_CHUNK_MISSING` even though the generated
 * entry imports no runtime at all.
 *
 * The contract: the runtime requirement is a property of the GENERATED ENTRY,
 * not of the emission shape. So this app must build, ship both stylesheets
 * (document sheet + the shadow components' sheet, with the DSD links the SSR
 * half declares) and still ship ZERO client JavaScript. A runtime chunk must
 * never be emitted merely to satisfy the guard, and the shadow utility
 * resource must never be dropped on this path.
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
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

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');

const fixtureRoots: string[] = [];
let appDir: string;
let buildLogs = '';

async function write(joinedPath: string, content: string): Promise<void> {
  await mkdir(joinedPath.slice(0, joinedPath.lastIndexOf('/')), { recursive: true });
  await writeFile(joinedPath, content, 'utf8');
}

/** Zero islands, no enhanced forms, Tailwind ON, one static shadow component. */
async function buildCssOnlyFixture(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'oe-tailwind-css-only-'));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDirPath = join(root, 'app');

  await write(
    join(appDirPath, 'package.json'),
    JSON.stringify({
      name: 'oe-tailwind-css-only-proof',
      private: true,
      type: 'module',
      imports: { '#components/*': './app/components/*' },
    }),
  );
  await write(
    join(appDirPath, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      "export default defineConfig({ base: '/', plugins: [openElement()] });",
      '',
    ].join('\n'),
  );
  await write(
    join(appDirPath, 'openelement.config.ts'),
    [
      "import { defineConfig } from '@openelement/router';",
      '',
      "export default defineConfig({ tailwind: { theme: ['app/theme.css'] } });",
      '',
    ].join('\n'),
  );
  await write(join(appDirPath, 'app', 'theme.css'), '@theme { --color-proof-role: #123456; }\n');
  // GENERATED lane (F16: class → function). The card is a page-local STATIC
  // component — no `hydrate`, so it is never delivered to the client. Its tag
  // must be declared because `app/components/` is outside the islands directory,
  // and `root: 'shadow'` is what keeps the utility rules in the shadow component
  // sheet this suite measures.
  await write(
    join(appDirPath, 'app', 'components', 'css-only-card.tsx'),
    [
      "import { defineIslandConfig } from '@openelement/router';",
      '',
      "export const openElement = defineIslandConfig({ tag: 'css-only-card', root: 'shadow' });",
      '',
      'export default function CssOnlyCard() {',
      "  return <div class='p-[17px]'>css only</div>;",
      '}',
      '',
    ].join('\n'),
  );
  await write(
    join(appDirPath, 'app', 'components', 'alias-card.tsx'),
    `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'oe-alias-card', root: 'shadow' });
export default function AliasCard() {
  return <div class="p-[13px]">alias card</div>;
}
`,
  );
  // The page is a SERVER FUNCTION PAGE: its output is document content, so the
  // app keeps shipping zero client JavaScript while the nested shadow component
  // still renders its DSD template and declares the component sheet. The lane
  // admits only an EXPORTED function of this module.
  await write(
    join(appDirPath, 'app', 'routes', 'index.tsx'),
    [
      "import { definePage } from '@openelement/router';",
      "import '../components/css-only-card.tsx';",
      "import '#components/alias-card.tsx';",
      '',
      'export function CssOnlyPage() {',
      '  return (',
      '    <main>',
      '      <css-only-card></css-only-card>',
      '      <oe-alias-card></oe-alias-card>',
      '    </main>',
      '  );',
      '}',
      '',
      "export default definePage(CssOnlyPage, { head: { title: 'CSS-only Tailwind proof' } });",
      '',
    ].join('\n'),
  );

  await mkdir(join(appDirPath, 'node_modules', '@openelement'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages', 'router'),
    join(appDirPath, 'node_modules', '@openelement', 'router'),
  );
  await symlink(
    join(REPO_ROOT, 'packages', 'element'),
    join(appDirPath, 'node_modules', '@openelement', 'element'),
  );
  await symlink(join(REPO_ROOT, 'node_modules', 'vite'), join(appDirPath, 'node_modules', 'vite'));
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'hono'),
    join(appDirPath, 'node_modules', 'hono'),
  );
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'tailwindcss'),
    join(appDirPath, 'node_modules', 'tailwindcss'),
  );
  return appDirPath;
}

beforeAll(async () => {
  appDir = await buildCssOnlyFixture();
  const build = spawn(process.execPath, [ROUTER_BUILD_CLI], { cwd: appDir });
  build.stdout.on('data', (chunk) => (buildLogs += chunk));
  build.stderr.on('data', (chunk) => (buildLogs += chunk));
  const code = await new Promise<number>((resolve) => build.on('exit', (c) => resolve(c ?? -1)));
  expect(code, `CSS-only Tailwind fixture build failed:\n${buildLogs}`).toEqual(0);
  if (process.env.OE_KEEP_FIXTURE) console.log(`[fixture] ${appDir}`);
}, 240_000);

afterAll(async () => {
  if (process.env.OE_KEEP_FIXTURE) return;
  for (const root of fixtureRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

test('both stylesheets are emitted and linked: the document sheet and the shadow component sheet', async () => {
  const assetsDir = join(appDir, 'dist', 'client', 'assets');
  const cssFiles = (await readdir(assetsDir)).filter((name) => name.endsWith('.css'));
  const bodies = new Map(
    await Promise.all(
      cssFiles.map(async (name) => [name, await readFile(join(assetsDir, name), 'utf8')] as const),
    ),
  );

  const html = await readFile(join(appDir, 'dist', 'index.html'), 'utf8');
  const documentHref = html.match(
    /<link rel="stylesheet" href="(\/client\/assets\/[^"]+)"\s*\/>/,
  )?.[1];
  expect(documentHref, 'the document stylesheet is linked').toBeTruthy();
  const documentName = documentHref!.split('/').pop()!;
  expect(bodies.has(documentName), 'the document stylesheet is an emitted asset').toBe(true);

  const componentSheets = [...bodies.entries()].filter(([name]) => name !== documentName);
  expect(componentSheets, 'the shadow components sheet is emitted').toHaveLength(1);
  const [componentName, css] = componentSheets[0]!;
  expect(css, 'the relative-import candidate compiles into the sheet').toMatch(/padding:\s*17px/);
  expect(css, 'the #imports-reached candidate compiles into the sheet').toMatch(/padding:\s*13px/);
  expect(componentName).toMatch(/^[0-9a-f]{12}\.css$/);

  const declared = [
    ...html.matchAll(/<link rel="stylesheet" href="([^"]+)" data-oe-static-styles/g),
  ].map((match) => match[1]!);
  const componentHref = `/client/assets/${componentName}`;
  expect(declared).toEqual([componentHref, componentHref]);
  for (const tag of ['css-only-card', 'oe-alias-card']) {
    const shadow = html.match(
      new RegExp(`<${tag}\\b[^>]*><template shadowrootmode="open">([\\s\\S]*?)</template>`),
    )?.[1];
    expect(shadow, `${tag} declares the component sheet in its shadow template`).toContain(
      `href="${componentHref}" data-oe-static-styles`,
    );
  }
});

test('the CSS-only build ships no client JavaScript and no runtime chunk', () => {
  expect(
    existsSync(join(appDir, 'dist', 'client', 'islands')),
    'no island bundle may be emitted',
  ).toBe(false);
  expect(
    existsSync(join(appDir, 'dist', 'island-manifests')),
    'no island manifest pass runs without a client manifest',
  ).toBe(false);
  const assetsDir = join(appDir, 'dist', 'client', 'assets');
  const clientAssets = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
  expect(
    clientAssets.filter((name) => name.endsWith('.js')),
    'no JavaScript asset ships for a CSS-only build',
  ).toEqual([]);
  expect(buildLogs, 'the emission stage ran and reported itself').toContain(
    'Style-only emission complete',
  );
});
