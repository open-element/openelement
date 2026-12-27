/**
 * @openelement/router — authored `.css` edges compile through the Tailwind
 * pipeline in the production client build (#1926 finding R5).
 *
 * An island's `styles` sidecar is an independent CSS entry emitted outside
 * the document stylesheet graph. The client build used to load that entry
 * through the full outer pipeline, where `@tailwindcss/vite` processed
 * `@apply`; the isolated nested compile introduced with the Beta1 HTTP work
 * mounted no style-engine plugins, so production shipped the raw at-rules
 * while dev still compiled them. This builds a real fixture through the
 * Router CLI and asserts the emitted content-addressed asset is processed.
 */

import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { runBuild, write } from './composition-build-testlib.ts';
import { styleAssetFileName } from '../src/vite/internal/style-assets-identity.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');

const fixtureRoots: string[] = [];
let appDir: string;
let buildLogs = '';

async function buildFixture(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'oe-tailwind-authored-css-'));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const app = join(root, 'app');

  await write(
    join(app, 'package.json'),
    JSON.stringify({ name: 'oe-tailwind-authored-css-proof', private: true, type: 'module' }),
  );
  await write(
    join(app, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      "export default defineConfig({ base: '/', plugins: [openElement()] });",
      '',
    ].join('\n'),
  );
  await write(
    join(app, 'openelement.config.ts'),
    [
      "import type { OpenElementUserConfig } from '@openelement/router';",
      '',
      "export default { tailwind: { theme: ['app/theme.css'] } } satisfies OpenElementUserConfig;",
      '',
    ].join('\n'),
  );
  await write(join(app, 'app', 'theme.css'), '@theme { --color-proof-role: #123456; }\n');
  // A real Tailwind-authored component sheet: `@reference` admits `@apply`
  // without importing (and duplicating) the whole document stylesheet into
  // every shadow root.
  await write(
    join(app, 'app', 'islands', 'styled-card.css'),
    [
      "@reference 'tailwindcss';",
      ':host { display: block; }',
      '.card {',
      '  @apply p-4;',
      '  color: var(--color-proof-role);',
      '}',
      '',
    ].join('\n'),
  );
  await write(
    join(app, 'app', 'islands', 'styled-card.tsx'),
    [
      "import { defineIslandConfig } from '@openelement/router';",
      '',
      'export const openElement = defineIslandConfig({',
      "  tag: 'styled-card',",
      "  hydrate: 'idle',",
      '  ssr: true,',
      "  root: 'shadow',",
      "  styles: ['./styled-card.css'],",
      '});',
      '',
      'export default function StyledCard() {',
      "  return <div class='card'>styled card</div>;",
      '}',
      '',
    ].join('\n'),
  );
  await write(
    join(app, 'app', 'components', 'proof-page.tsx'),
    [
      "import { defineIslandConfig } from '@openelement/router';",
      '',
      "export const openElement = defineIslandConfig({ tag: 'proof-page', root: 'shadow' });",
      '',
      'export default function ProofPage() {',
      '  return <main><styled-card></styled-card></main>;',
      '}',
      '',
    ].join('\n'),
  );
  await write(
    join(app, 'app', 'routes', 'index.tsx'),
    [
      "import { definePage } from '@openelement/router';",
      "import ProofPage from '../components/proof-page.tsx';",
      '',
      "export default definePage(ProofPage, { renderIntent: { mode: 'static' } });",
      '',
    ].join('\n'),
  );

  await mkdir(join(app, 'node_modules', '@openelement'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages', 'router'),
    join(app, 'node_modules', '@openelement', 'router'),
  );
  await symlink(
    join(REPO_ROOT, 'packages', 'element'),
    join(app, 'node_modules', '@openelement', 'element'),
  );
  await symlink(join(REPO_ROOT, 'node_modules', 'vite'), join(app, 'node_modules', 'vite'));
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'hono'),
    join(app, 'node_modules', 'hono'),
  );
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'tailwindcss'),
    join(app, 'node_modules', 'tailwindcss'),
  );
  return app;
}

beforeAll(async () => {
  appDir = await buildFixture();
  const { code, output } = await runBuild(appDir);
  buildLogs = output;
  expect(code, `authored Tailwind CSS fixture build failed:\n${buildLogs}`).toEqual(0);
  if (process.env.OE_KEEP_FIXTURE) console.log(`[fixture] ${appDir}`);
}, 240_000);

afterAll(async () => {
  if (process.env.OE_KEEP_FIXTURE) return;
  for (const root of fixtureRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

test('the production client build emits the Tailwind-processed authored sheet, not raw @apply', async () => {
  const assetsDir = join(appDir, 'dist', 'client', 'assets');
  const cssFiles = (await readdir(assetsDir)).filter((file) => file.endsWith('.css'));
  const bodies = new Map(
    await Promise.all(
      cssFiles.map(async (file) => [file, await readFile(join(assetsDir, file), 'utf8')] as const),
    ),
  );
  const authored = [...bodies.entries()].find(([, css]) => css.includes('.card'));
  expect(
    authored,
    `no emitted asset contains the authored .card rule:\n${buildLogs}`,
  ).toBeDefined();
  const [fileName, css] = authored!;

  // The Tailwind peer ran on the authored entry: `@apply p-4` expanded into
  // real declarations and the at-rules are gone. Without the plugin the sheet
  // is emitted verbatim with raw `@reference` / `@apply` / `@theme` at-rules.
  expect(css).not.toMatch(/@apply\b/);
  expect(css).not.toMatch(/@reference\b/);
  expect(css).not.toMatch(/@theme\b/);
  expect(css.replace(/\s+/g, '')).toMatch(/\.card\{[^}]*padding:/);
  expect(css).toContain('var(--color-proof-role)');

  // The emitted name still describes exactly the bytes the browser receives.
  expect(fileName).toEqual(styleAssetFileName(css).replace('assets/', ''));

  // The SSR document declares the same emitted asset to the shadow host.
  const html = await readFile(join(appDir, 'dist', 'index.html'), 'utf8');
  expect(html).toContain(`/client/assets/${fileName}`);
});
