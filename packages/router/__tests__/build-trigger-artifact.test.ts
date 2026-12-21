import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, test } from 'vitest';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import { RESOLVED_BUILD_TRIGGER_ID } from '../src/vite/plugin-virtual-modules.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const publicFiles = {
  'assets/_virtual_open-hono-entry-client.js': 'export const client = "authored";',
  'assets/_virtual_open-hono-entry-client.js.map': '{"version":3,"sources":[],"mappings":""}',
  'assets/_virtual_open-build-trigger-author.js': 'export const fixture = "public";',
  'assets/src-user.js': 'export const dashboard = "public";',
  'assets/src-user.js.map': '{"version":3,"sources":["src-user.ts"],"mappings":"AAAA"}',
};

async function consumer(outDir: string, entryName: string, secondary: string | undefined) {
  const root = await mkdtemp(join(tmpdir(), 'oe-trigger-artifacts-'));
  roots.push(root);
  const namespace = join(root, 'node_modules/@openelement');
  await mkdir(namespace, { recursive: true });
  for (const name of ['router', 'compiler', 'element', 'protocol']) {
    await symlink(join(repo, 'packages', name), join(namespace, name), 'junction');
  }
  await symlink(join(repo, 'node_modules/vite'), join(root, 'node_modules/vite'), 'junction');

  const files = {
    'package.json': '{"name":"artifact-ownership","private":true,"type":"module"}',
    'src/user-entry.ts': "console.log('authored Vite entry');",
    'vite.config.ts': `
import { resolve } from 'node:path';
import { openElement, openPipeline } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: ${JSON.stringify(outDir)},
    emptyOutDir: false,
    sourcemap: true,
    manifest: true,
    rolldownOptions: {
      input: ['src/user-entry.ts'],
      output: [${[outDir, ...(secondary ? [secondary] : [])]
        .map(
          (dir, index) => `{
        dir: resolve(${JSON.stringify(dir)}),
        entryFileNames(chunk) {
          return chunk.facadeModuleId?.endsWith('/user-entry.ts')
            ? 'assets/src-bundled.js'
            : ${JSON.stringify(index === 0 ? entryName : 'framework/secondary-scheduling.js')};
        },
      }`,
        )
        .join(',')}],
    },
  },
  plugins: [${outDir === 'dist' ? 'openElement()' : `openPipeline({ output: { outDir: ${JSON.stringify(outDir)} } })`}, {
    name: 'authored-output',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'assets/src-emitted.js', source: 'export const userAsset = 1;' });
    },
  }],
});
`,
    'app/routes/index.tsx': `
import { definePage } from '@openelement/router';
import Home from '../components/home.tsx';
export default definePage(Home, { renderIntent: { mode: 'static' } });
`,
    'app/components/home.tsx': `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'proof-home', root: 'shadow', hydrate: 'none' });
export default function Home() { return <main>preserve assets</main>; }
`,
    [`${outDir}/assets/src-prior-build.js`]: 'export const previous = "preserve";',
    ...Object.fromEntries(
      Object.entries(publicFiles).map(([name, bytes]) => [`public/${name}`, bytes]),
    ),
  };
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  return root;
}

test.each([
  ['Router CLI', 'dist', 'assets/_virtual_open-build-trigger-[hash].js', undefined],
  ['Vite CLI', 'published/site', 'framework/scheduling-entry.js', 'published/aux'],
] as const)(
  '%s publishes the real assets without its own scheduling entry or map',
  async (command, directory, entryName, secondary) => {
    const root = await consumer(directory, entryName, secondary);
    const bin =
      command === 'Router CLI'
        ? join(repo, 'packages/router/src/cli/build.ts')
        : join(repo, 'node_modules/vite/bin/vite.js');
    const args = command === 'Router CLI' ? [bin] : [bin, 'build', '--configLoader', 'native'];
    const result = spawnSync(process.execPath, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status, result.stderr).toBe(0);
    const dist = join(root, directory);

    for (const [name, bytes] of Object.entries(publicFiles)) {
      await expect(readFile(join(dist, name), 'utf8')).resolves.toBe(bytes);
    }
    await expect(readFile(join(dist, 'assets/src-prior-build.js'), 'utf8')).resolves.toContain(
      'previous',
    );
    await expect(readFile(join(dist, 'assets/src-emitted.js'), 'utf8')).resolves.toContain(
      'userAsset',
    );
    const deployment = join(root, `${directory}-public`);
    const published = checkPublishOutput(dist);
    for (const [name, bytes] of Object.entries(publicFiles)) {
      await expect(readFile(join(deployment, name), 'utf8')).resolves.toBe(bytes);
      expect(published.files.has(name)).toBe(true);
    }
    await expect(readFile(join(deployment, 'assets/src-bundled.js'), 'utf8')).resolves.toContain(
      'authored Vite entry',
    );
    expect(published.files.has('assets/src-bundled.js')).toBe(true);
    expect(published.files.has('assets/src-bundled.js.map')).toBe(true);
    expect(published.files.has('assets/src-emitted.js')).toBe(false);
    expect(published.files.has('assets/src-prior-build.js')).toBe(false);

    const manifests: string[] = [];
    for (const outputDir of [directory, ...(secondary ? [secondary] : [])]) {
      const output = join(root, outputDir);
      const paths = (await readdir(output, { recursive: true })).map((path) =>
        path.replaceAll('\\', '/'),
      );
      expect(
        paths.filter((path) => path.startsWith('assets/_virtual_open-build-trigger-')),
      ).toEqual(['assets/_virtual_open-build-trigger-author.js']);
      expect(paths).not.toContain('framework/scheduling-entry.js');
      expect(paths).not.toContain('framework/scheduling-entry.js.map');
      expect(paths).not.toContain('framework/secondary-scheduling.js');
      expect(paths).not.toContain('framework/secondary-scheduling.js.map');
      await expect(readFile(join(output, 'assets/src-bundled.js'), 'utf8')).resolves.toContain(
        'authored Vite entry',
      );
      await expect(readFile(join(output, 'assets/src-bundled.js.map'), 'utf8')).resolves.toContain(
        'src/user-entry.ts',
      );
      if (paths.includes('.vite/manifest.json')) {
        manifests.push(await readFile(join(output, '.vite/manifest.json'), 'utf8'));
      }
    }
    expect(manifests.length).toBeGreaterThan(0);
    for (const text of manifests) {
      expect(text).toContain('src/user-entry.ts');
      expect(text).not.toContain('virtual:open-build-trigger');
      expect(text).not.toContain('_virtual_open-build-trigger');
      expect(text).not.toContain('scheduling.js');
      expect(text).not.toContain('scheduling-entry.js');
    }
    const html = await readFile(join(dist, 'index.html'), 'utf8');
    expect(html).toContain('preserve assets');
    expect(html).not.toContain('_virtual_open-build-trigger-');
    expect(html).not.toContain('scheduling-entry.js');
    expect(html).not.toContain('secondary-scheduling.js');
  },
  120_000,
);

test('the output hook removes only a provably private entry and its declared map', () => {
  const hook = createOpenPlugin().find(({ name }) => name === 'open:build-trigger')?.generateBundle;
  if (typeof hook !== 'object') throw new Error('Expected an ordered output hook');
  expect(hook.order).toBe('pre');
  const run = hook.handler as (options: unknown, bundle: unknown) => void;
  const trigger = {
    type: 'chunk',
    fileName: 'probe.js',
    isEntry: true,
    facadeModuleId: RESOLVED_BUILD_TRIGGER_ID,
    moduleIds: [RESOLVED_BUILD_TRIGGER_ID],
    code: '',
    imports: [],
    dynamicImports: [],
    sourcemapFileName: 'debug/own.map',
  };
  const author = {
    ...trigger,
    fileName: 'assets/src-user.js',
    facadeModuleId: '/src/user.ts',
    moduleIds: ['/src/user.ts'],
    code: 'import("./probe.js");',
    sourcemapFileName: null,
  };
  const map = { type: 'asset', fileName: 'debug/own.map' };
  const extraMap = { type: 'asset', fileName: 'probe.js.map' };
  const files = {
    [trigger.fileName]: trigger,
    [map.fileName]: map,
    [extraMap.fileName]: extraMap,
  };

  const removable = { ...files, [author.fileName]: author };
  run({}, removable);
  expect(removable).toEqual({ [extraMap.fileName]: extraMap, [author.fileName]: author });

  for (const undecidable of [
    { ...files, [trigger.fileName]: { ...trigger, code: 'console.log("application");' } },
    {
      ...files,
      [trigger.fileName]: { ...trigger, moduleIds: [...trigger.moduleIds, '/src/user.ts'] },
    },
    { ...files, [author.fileName]: { ...author, imports: ['probe.js'] } },
    { ...files, [author.fileName]: { ...author, dynamicImports: ['probe.js'] } },
  ]) {
    const keys = Object.keys(undecidable);
    run({}, undecidable);
    expect(Object.keys(undecidable)).toEqual(keys);
  }
});

test('CSS entries in build.rollupOptions.input are sealed into dist-public and publish-manifest.json without the virtual build trigger', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-phase1-css-entry-'));
  roots.push(root);
  const namespace = join(root, 'node_modules/@openelement');
  await mkdir(namespace, { recursive: true });
  for (const name of ['router', 'compiler', 'element', 'protocol']) {
    await symlink(join(repo, 'packages', name), join(namespace, name), 'junction');
  }
  await symlink(join(repo, 'node_modules/vite'), join(root, 'node_modules/vite'), 'junction');

  const files = {
    'package.json': '{"name":"css-entry-publish","private":true,"type":"module"}',
    'assets/site-chrome.css':
      ':root { --chrome-accent: #0f172a; }\nbody { background: url("./icon.svg"); }\n',
    'assets/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 1"/></svg>',
    'assets/declared.js': 'console.log("declared")',
    'vite.config.ts': `
import { fileURLToPath } from 'node:url';
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      input: ['site-chrome.css','declared.js'].map(name => fileURLToPath(new URL('./assets/'+name, import.meta.url))),
      output: {
        entryFileNames: 'assets/[name].js',
        assetFileNames: (asset) => asset.names.includes('icon.svg') ? 'media/icon.svg' :
          asset.names.includes('site-chrome.css')
            ? 'assets/site-chrome.css'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    openElement(),
    {
      name: 'private-build-note',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'build-note.txt', source: 'workspace-only' });
        this.emitFile({ type: 'asset', fileName: 'private/icon.svg', originalFileName:'private/icon.svg', source:'unrelated icon' });
        this.emitFile({ type: 'asset', fileName: 'assets/declared.js.map', source: 'unrelated map' });
      },
    },
  ],
});
`,
    'app/routes/index.tsx': `
import { definePage } from '@openelement/router';
import Home from '../components/home.tsx';
export default definePage(Home, { renderIntent: { mode: 'static' } });
`,
    'app/components/home.tsx': `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'chrome-home', root: 'shadow', hydrate: 'none' });
export default function Home() { return <main>chrome css published</main>; }
`,
  };
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }

  const bin = join(repo, 'packages/router/src/cli/build.ts');
  const result = spawnSync(process.execPath, [bin], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(result.status, result.stderr).toBe(0);

  const dist = join(root, 'dist');
  await expect(readFile(join(dist, 'build-note.txt'), 'utf8')).resolves.toBe('workspace-only');
  const published = checkPublishOutput(dist);
  expect(published.files.has('assets/site-chrome.css')).toBe(true);
  expect(published.files.has('media/icon.svg')).toBe(true);
  expect(published.files.has('assets/declared.js')).toBe(true);
  for (const file of ['private/icon.svg', 'assets/declared.js.map']) {
    expect(await readFile(join(dist, file), 'utf8')).toContain('unrelated');
    expect.soft(published.files.has(file), file).toBe(false);
  }
  expect(published.files.has('build-note.txt')).toBe(false);
  await expect(readFile(join(published.root, 'assets/site-chrome.css'), 'utf8')).resolves.toContain(
    '--chrome-accent',
  );
  expect([...published.files.keys()].some((path) => path.includes('open-build-trigger'))).toBe(
    false,
  );
  const manifestText = await readFile(join(dist, 'publish-manifest.json'), 'utf8');
  expect(manifestText).toContain('"assets/site-chrome.css"');
  expect(manifestText).not.toContain('open-build-trigger');
}, 120_000);
