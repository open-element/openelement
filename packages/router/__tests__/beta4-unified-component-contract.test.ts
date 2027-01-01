/**
 * B4-04/B4-12b — unified component contract: the same zero-config Counter
 * source (no sidecar, no defineElement) builds through the Router app, the
 * standalone `@openelement/element/vite` plugin, and the component-package
 * producer `@openelement/compiler/package`.
 */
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
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { afterEach, expect, test } from 'vitest';
import { buildComponentPackage } from '@openelement/compiler/package';
import { buildApp } from '../src/vite/index.ts';
import { resetBuildExitRecords } from '../src/vite/internal/build-diagnostics.ts';

const REPO_ROOT = join(import.meta.dirname!, '../../..');
const FIXTURE_DIR = join(import.meta.dirname!, 'fixtures/beta4-unified-counter');
const cleanupDirs: string[] = [];

afterEach(async () => {
  resetBuildExitRecords();
  for (const dir of cleanupDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-b4-unified-'));
  cleanupDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  await mkdir(join(dir, 'node_modules/@openelement'), { recursive: true });
  for (const pkg of ['protocol', 'element', 'compiler', 'router'] as const) {
    await symlink(
      await realpath(join(REPO_ROOT, 'packages', pkg)),
      join(dir, 'node_modules/@openelement', pkg),
      'dir',
    );
  }
  await symlink(
    await realpath(dirname(fileURLToPath(import.meta.resolve('vite/package.json')))),
    join(dir, 'node_modules/vite'),
    'dir',
  );
  return dir;
}

async function fixtureSource(): Promise<{ tsx: string; css: string }> {
  return {
    tsx: await readFile(join(FIXTURE_DIR, 'counter.tsx'), 'utf8'),
    css: await readFile(join(FIXTURE_DIR, 'counter.css'), 'utf8'),
  };
}

test('the same zero-config Counter source builds in Router, standalone Vite and a component package', async () => {
  const { tsx, css } = await fixtureSource();

  // (a) Router app.
  const routerRoot = await createProject({
    'package.json': JSON.stringify({
      name: 'unified-counter-router',
      private: true,
      type: 'module',
    }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    layout: false,
    ledger: true,
  })],
};
`,
    'app/components/counter.tsx': tsx,
    'app/components/counter.css': css,
    'app/routes/index.tsx': `import Counter from '../components/counter';
export default function HomePage() {
  return <main><Counter start={3} /></main>;
}
`,
  });
  await buildApp({ root: routerRoot, logLevel: 'silent' });
  const routerHtml = await readFile(join(routerRoot, 'dist-public/index.html'), 'utf8');
  expect(routerHtml).toContain('<oe-counter');
  expect(routerHtml).toContain('<div class="counter">');
  expect(routerHtml).toContain('<!--oe:t:0-->3<!--oe:/t:0-->');
  const routerLedger = JSON.parse(
    await readFile(join(routerRoot, 'dist/oe-ledger.json'), 'utf8'),
  ) as {
    components: Array<Record<string, unknown>>;
  };
  expect(routerLedger.components.find((entry) => entry.name === 'Counter')).toMatchObject({
    liveness: 'live',
    tagName: 'oe-counter',
    rootMode: 'light',
  });

  // (b) Standalone Vite app using @openelement/element/vite.
  const standaloneRoot = await createProject({
    'package.json': JSON.stringify({
      name: 'unified-counter-standalone',
      private: true,
      type: 'module',
    }),
    'vite.config.js': `import { element } from '@openelement/element/vite';
export default { plugins: [element()] };
`,
    'index.html': `<!doctype html>
<html lang="en"><body><oe-counter></oe-counter><script type="module" src="/entry.ts"></script></body></html>
`,
    'entry.ts': "import './counter.tsx';\n",
    'counter.tsx': tsx,
    'counter.css': css,
  });
  const output = await viteBuild({
    root: standaloneRoot,
    logLevel: 'silent',
    build: { write: false, minify: false },
  });
  const chunks = (Array.isArray(output) ? output : [output])
    .flatMap((item) => item.output ?? [])
    .filter((item) => item.type === 'chunk')
    .map((item) => item.code)
    .join('\n');
  expect(chunks).toMatch(/customElements\.define\([`'"]oe-counter[`'"]/);
  expect(chunks).toContain('counter.tsx#Counter');
  expect(chunks).toMatch(/addEventListener\([`'"]click[`'"]/);
  expect(chunks).not.toContain('requires the OpenElement Vite plugin');

  // (c) Component package built with @openelement/compiler/package.
  const packageRoot = await createProject({
    'package.json': JSON.stringify({
      name: '@acme/unified-counter',
      version: '1.0.0',
      type: 'module',
      exports: { './counter': './src/counter.tsx' },
    }),
    'src/counter.tsx': tsx,
    'src/counter.css': css,
  });
  const built = buildComponentPackage({
    root: packageRoot,
    outDir: join(packageRoot, 'dist-package'),
  });
  expect(built.files).toEqual([
    'dist/counter.d.ts',
    'dist/counter.js',
    'dist/manifest.d.ts',
    'dist/manifest.js',
    'package.json',
    'styles/counter.css',
  ]);
  const packageModule = await readFile(join(built.packageRoot, 'dist/counter.js'), 'utf8');
  expect(packageModule).toContain('customElements.define("oe-counter"');
  expect(packageModule).toContain("'../styles/counter.css'");
  expect(packageModule).toContain('export const __oe_component_Counter = Object.freeze({');
  expect(packageModule).toContain('src/counter.tsx#Counter');
  expect((built.componentManifest.components[0] as Record<string, unknown>)['tag']).toBe(
    'oe-counter',
  );
  expect(built.componentManifest.components[0]).toMatchObject({
    module: '@acme/unified-counter/counter',
    export: 'Counter',
    styles: ['./styles/counter.css'],
  });
  const packageFiles = await readdir(built.packageRoot, { recursive: true });
  expect(packageFiles.map((path) => path.split('\\').join('/'))).toContain('styles/counter.css');
  expect(await readFile(join(built.packageRoot, 'styles/counter.css'), 'utf8')).toBe(css);
});
