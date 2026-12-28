import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import {
  mkdir,
  mkdtemp,
  writeFile,
  copyFile,
  readdir,
  readFile,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  candidateTarballs,
  readConsumerDependencySpecs,
  readProductVersion,
} from './verify-beta3-candidate-lib.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
if (!process.argv[2])
  throw Error('Pass the directory containing the packed element, router and create tarballs');
const candidate = resolve(process.argv[2]);
const productVersion = await readProductVersion(repoRoot);
const tarballs = candidateTarballs(candidate, productVersion);
for (const tarball of tarballs) {
  try {
    await access(tarball);
  } catch {
    throw Error(
      `Missing packed tarball ${tarball} for ${productVersion}; run the packed dry-run first`,
    );
  }
}
const consumerDependencies = await readConsumerDependencySpecs(repoRoot);
const app = await mkdtemp(join(tmpdir(), 'oe-beta3-consumer-'));
await writeFile(join(app, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
console.log(`Installing in ${app}`);
execFileSync(
  'npm',
  ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...tarballs, ...consumerDependencies],
  { cwd: app, stdio: 'inherit' },
);
const installed = await readdir(join(app, 'node_modules/@openelement'));
assert.ok(!installed.includes('compiler') && !installed.includes('protocol'));
for (const name of ['element', 'router', 'create']) {
  const manifest = JSON.parse(
    await readFile(join(app, 'node_modules/@openelement', name, 'package.json'), 'utf8'),
  );
  assert.ok(!JSON.stringify(manifest).includes('workspace:'));
  if (name === 'element') assert.ok(!manifest.dependencies?.['@openelement/router']);
}
execFileSync(join(app, 'node_modules/.bin/create-openelement'), ['--help'], {
  cwd: app,
  stdio: 'pipe',
});
await writeFile(
  join(app, 'probe.ts'),
  `
import { signal } from '@openelement/element';
import { element } from '@openelement/element/vite';
import { buildComponentPackage } from '@openelement/element/package';
import { openElement } from '@openelement/router/vite';
import { createRouteMiddleware, type HttpHandler } from '@openelement/router/http';
const count = signal(1);
const handler: HttpHandler = () => new Response(String(count.value));
void createRouteMiddleware([{ path: '/test', handlers: { GET: handler } }]);
void [element, buildComponentPackage, openElement];
`,
);
await writeFile(
  join(app, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: {
      strict: true,
      skipLibCheck: false,
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      target: 'ES2022',
      types: ['node'],
      noEmit: true,
    },
    include: ['probe.ts'],
  }),
);
execFileSync(join(app, 'node_modules/.bin/tsc'), ['-p', '.'], { cwd: app, stdio: 'inherit' });
await writeFile(
  join(app, 'http.mjs'),
  `
import { createRouteMiddleware } from '@openelement/router/http';
import assert from 'node:assert/strict';
const dispatch = createRouteMiddleware([{ path: '/test', handlers: { GET: () => new Response('ok') } }]);
const response = await dispatch(new Request('https://example.test/test'), async () => new Response('missing', {status: 404}));
assert.equal(response.status, 200);
assert.equal(await response.text(), 'ok');
`,
);
execFileSync(process.execPath, ['http.mjs'], { cwd: app, stdio: 'inherit' });
if (process.argv.includes('--node22')) {
  execFileSync('npm', ['exec', '--yes', '--package=node@22.12.0', '--', 'node', 'http.mjs'], {
    cwd: app,
    stdio: 'inherit',
  });
}
await writeFile(
  join(app, 'vite.config.js'),
  `
import { element } from '@openelement/element/vite';
export default { plugins: [element({ generatedElementSite(id) {
  return id === 'counter.tsx' ? { tag: 'proof-counter', root: 'shadow' } : null;
} }), { name: 'check-browser-graph', generateBundle(_options, bundle) {
  for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk') {
    for (const id of Object.keys(chunk.modules)) {
      if (id.includes('/typescript/') || id.includes('/@typescript/typescript6/')) {
        throw Error('TypeScript compiler entered the browser graph: ' + id);
      }
    }
  }
} }] };
`,
);
await writeFile(
  join(app, 'index.html'),
  '<proof-counter></proof-counter><script type="module" src="/register.js"></script>',
);
for (const file of ['counter.tsx', 'register.js']) {
  await copyFile(
    new URL(`../../examples/standalone-vite/${file}`, import.meta.url),
    join(app, file),
  );
}
execFileSync(join(app, 'node_modules/.bin/vite'), ['build'], { cwd: app, stdio: 'inherit' });
const full = join(app, 'fullstack');
await mkdir(join(full, 'app/routes'), { recursive: true });
await mkdir(join(full, 'app/components'), { recursive: true });
await writeFile(join(full, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
await writeFile(
  join(full, 'vite.config.js'),
  "import { openElement } from '@openelement/router/vite';\n" +
    "export default { plugins: openElement({ layout: false, routesDir: 'app/routes' }) };\n",
);
await writeFile(
  join(full, 'app/routes/index.tsx'),
  'export const head = { title: "Beta 3 probe" };\n' +
    'export default function Page() { return <main><h1>Beta 3 probe</h1></main>; }\n',
);
execFileSync(join(app, 'node_modules/.bin/oe'), ['build'], { cwd: full, stdio: 'inherit' });
assert.match(await readFile(join(full, 'dist/index.html'), 'utf8'), /Beta 3 probe/);
if (process.argv.includes('--node22')) {
  await rm(join(full, 'dist/index.html'));
  execFileSync(
    'npm',
    [
      'exec',
      '--yes',
      '--package=node@22.12.0',
      '--',
      'node',
      'node_modules/vite/bin/vite.js',
      'build',
    ],
    { cwd: app, stdio: 'inherit' },
  );
  execFileSync(
    'npm',
    [
      'exec',
      '--yes',
      '--package=node@22.12.0',
      '--',
      'node',
      join(app, 'node_modules/@openelement/router/src/cli/cli.js'),
      'build',
    ],
    { cwd: full, stdio: 'inherit' },
  );
  assert.match(await readFile(join(full, 'dist/index.html'), 'utf8'), /Beta 3 probe/);
  execFileSync(
    'npm',
    [
      'exec',
      '--yes',
      '--package=node@22.12.0',
      '--',
      'node',
      join(app, 'node_modules/@openelement/create/src/cli.js'),
      'scaffold-probe',
      '--no-install',
      '--no-git',
    ],
    { cwd: app, stdio: 'inherit' },
  );
  const scaffold = JSON.parse(await readFile(join(app, 'scaffold-probe/package.json'), 'utf8'));
  assert.equal(scaffold.name, 'scaffold-probe');
  const scaffoldDir = join(app, 'scaffold-probe');
  execFileSync(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...tarballs.slice(0, 2)],
    {
      cwd: scaffoldDir,
      stdio: 'inherit',
    },
  );
  for (const script of ['typecheck', 'build', 'test']) {
    execFileSync('npm', ['run', script], { cwd: scaffoldDir, stdio: 'inherit' });
  }
  assert.match(
    await readFile(join(scaffoldDir, 'dist/index.html'), 'utf8'),
    /Rendered before JavaScript arrives/,
  );
  for (const mode of ['wintercg', 'hono', 'fetch']) {
    const name = 'http-' + mode;
    execFileSync(
      join(app, 'node_modules/.bin/create-openelement'),
      [name, '--http=' + mode, '--no-install', '--no-git'],
      { cwd: app, stdio: 'inherit' },
    );
    const directory = join(app, name);
    await symlink(join(app, 'node_modules'), join(directory, 'node_modules'), 'dir');
    for (const script of ['typecheck', 'build', 'test']) {
      execFileSync('npm', ['run', script], { cwd: directory, stdio: 'inherit' });
    }
    assert.match(
      await readFile(join(directory, 'dist-public/index.html'), 'utf8'),
      /Hello from an HTTP entry/,
    );
  }
}
console.log(`Typecheck, HTTP and Vite build passed. Consumer ${app}`);
