import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access } from 'node:fs/promises';
import {
  mkdir,
  mkdtemp,
  writeFile,
  copyFile,
  cp,
  readdir,
  readFile,
  rm,
  symlink,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CANDIDATE_PACKAGES,
  candidateTarballName,
  candidateTarballs,
  node22NodeArgs,
  node22ScriptsShell,
  node22ShellArgs,
  readConsumerDependencySpecs,
  readProductVersion,
} from './verify-beta3-candidate-lib.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const fromRepo = process.argv.includes('--from-repo');
const positionalArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!fromRepo && positionalArgs.length !== 1) {
  throw Error(
    'Pass the directory containing the packed element, router and create tarballs, or pass --from-repo after the packed dry-run',
  );
}
if (fromRepo && positionalArgs.length > 0) {
  throw Error('Pass either a candidate directory or --from-repo, not both');
}
const productVersion = await readProductVersion(repoRoot);
const candidate = fromRepo ? repoRoot : resolve(positionalArgs[0]);
const tarballs = fromRepo
  ? CANDIDATE_PACKAGES.map((name) =>
      join(repoRoot, 'packages', name, candidateTarballName(name, productVersion)),
    )
  : candidateTarballs(candidate, productVersion);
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
// npm accepts file: URL specs and they avoid Windows drive/shell quoting.
const tarballSpecs = tarballs.map((tarball) => pathToFileURL(tarball).href);
const tarballSpecFor = (name) => pathToFileURL(tarballs[CANDIDATE_PACKAGES.indexOf(name)]).href;
const rootVitePin = consumerDependencies
  .find((spec) => spec.startsWith('vite@'))
  ?.slice('vite@'.length);
assert.ok(rootVitePin, 'root package.json must pin vite');

/** Resolve the npm CLI entry so Windows never depends on a .cmd shell shim. */
function resolveNpmCli() {
  const fromEnv = process.env.npm_execpath;
  if (
    typeof fromEnv === 'string' &&
    /(?:^|[\\/])npm-cli\.js$/.test(fromEnv) &&
    existsSync(fromEnv)
  ) {
    return fromEnv;
  }
  const exeDir = dirname(process.execPath);
  const candidates = [
    join(exeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(exeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((candidatePath) => existsSync(candidatePath));
}

/** Run the npm CLI through the current Node binary (cross-platform). */
function runNpm(args, options = {}) {
  const npmCli = resolveNpmCli();
  if (npmCli) {
    execFileSync(process.execPath, [npmCli, ...args], { stdio: 'inherit', ...options });
    return;
  }
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...options,
  });
}

/** Run one installed JavaScript entry through the current Node binary. */
function runNodeEntry(entry, args, options = {}) {
  execFileSync(process.execPath, [entry, ...args], { stdio: 'inherit', ...options });
}

/** Run one Node invocation through the Node 22.12.0 binary. */
function runNode22(cwd, args) {
  runNpm(node22NodeArgs(args), { cwd });
}

/** Run the release-candidate package scripts under Node 22.12.0, not the host Node. */
function runPackageScriptsUnderNode22(directory) {
  // Run the package scripts on bare Node 22.12.0; the verifier injects no Node
  // options, so Node 22.12 compatibility must come from the product itself.
  runNpm(node22ShellArgs(node22ScriptsShell(['typecheck', 'build', 'test'])), {
    cwd: directory,
  });
}

const app = await mkdtemp(join(tmpdir(), 'oe-beta3-consumer-'));
await writeFile(join(app, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
console.log(`Installing in ${app}`);
runNpm(
  [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    ...tarballSpecs,
    ...consumerDependencies,
  ],
  { cwd: app },
);
const installed = await readdir(join(app, 'node_modules/@openelement'));
assert.ok(!installed.includes('compiler') && !installed.includes('protocol'));
for (const name of ['element', 'router', 'create']) {
  const manifest = JSON.parse(
    await readFile(join(app, 'node_modules/@openelement', name, 'package.json'), 'utf8'),
  );
  assert.ok(!JSON.stringify(manifest).includes('workspace:'));
  if (name === 'element') assert.ok(!manifest.dependencies?.['@openelement/router']);
  if (name === 'router') {
    assert.ok(!manifest.dependencies?.vite, 'packed Router must not depend on vite at runtime');
    assert.equal(manifest.peerDependencies?.vite, `>=${rootVitePin}`);
    assert.equal(manifest.peerDependenciesMeta?.vite?.optional, true);
  }
}
runNodeEntry(join(app, 'node_modules/@openelement/create/src/cli.js'), ['--help'], {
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
runNodeEntry(join(app, 'node_modules/typescript/bin/tsc'), ['-p', '.'], {
  cwd: app,
  stdio: 'inherit',
});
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
  runNode22(app, ['http.mjs']);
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
runNodeEntry(join(app, 'node_modules/vite/bin/vite.js'), ['build'], {
  cwd: app,
  stdio: 'inherit',
});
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
runNodeEntry(join(app, 'node_modules/@openelement/router/src/cli/cli.js'), ['build'], {
  cwd: full,
  stdio: 'inherit',
});
assert.match(await readFile(join(full, 'dist/index.html'), 'utf8'), /Beta 3 probe/);

async function verifyStartWithoutVite() {
  const prod = await mkdtemp(join(tmpdir(), 'oe-beta3-prod-start-'));
  const port = await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(address.port));
    });
  });
  await writeFile(
    join(prod, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: {
        '@openelement/element': tarballSpecFor('element'),
        '@openelement/router': tarballSpecFor('router'),
      },
    }),
  );
  try {
    runNpm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: prod,
      stdio: 'inherit',
    });
    assert.ok(
      !existsSync(join(prod, 'node_modules/vite')),
      'production install must not receive vite from Router',
    );
    await cp(join(full, 'dist'), join(prod, 'dist'), { recursive: true });
    await cp(join(full, 'dist-public'), join(prod, 'dist-public'), { recursive: true });
    const child = spawn(
      process.execPath,
      [join(prod, 'node_modules/@openelement/router/src/cli/cli.js'), 'start'],
      {
        cwd: prod,
        env: {
          ...process.env,
          OPEN_ELEMENT_HOST: '127.0.0.1',
          OPEN_ELEMENT_PORT: String(port),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      output += String(chunk);
    });
    const exited = new Promise((resolve) => {
      child.once('exit', (code) => resolve(code ?? -1));
    });
    try {
      let response;
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          response = await fetch(`http://127.0.0.1:${port}/`);
          if (response.status === 200) break;
        } catch {
          // Server is still starting.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(
        response?.status,
        200,
        `oe start without a runtime vite dependency failed:\n${output}`,
      );
      assert.match(await response.text(), /Beta 3 probe/);
    } finally {
      child.kill('SIGTERM');
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000).unref())]);
    }
  } finally {
    await rm(prod, { recursive: true, force: true });
  }
}

await verifyStartWithoutVite();
if (process.argv.includes('--node22')) {
  await rm(join(full, 'dist/index.html'));
  runNode22(app, ['node_modules/vite/bin/vite.js', 'build']);
  runNode22(full, [join(app, 'node_modules/@openelement/router/src/cli/cli.js'), 'build']);
  assert.match(await readFile(join(full, 'dist/index.html'), 'utf8'), /Beta 3 probe/);
  runNode22(app, [
    join(app, 'node_modules/@openelement/create/src/cli.js'),
    'scaffold-probe',
    '--no-install',
    '--no-git',
  ]);
  const scaffold = JSON.parse(await readFile(join(app, 'scaffold-probe/package.json'), 'utf8'));
  assert.equal(scaffold.name, 'scaffold-probe');
  const scaffoldDir = join(app, 'scaffold-probe');
  runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', ...tarballSpecs.slice(0, 2)], {
    cwd: scaffoldDir,
    stdio: 'inherit',
  });
  // Create's scaffold and every installed HTTP scaffold run all three package
  // scripts through Node 22.12.0 (npm exec puts 22.12 first on PATH for both
  // npm and every #!/usr/bin/env node child).
  runPackageScriptsUnderNode22(scaffoldDir);
  assert.match(
    await readFile(join(scaffoldDir, 'dist/index.html'), 'utf8'),
    /Rendered before JavaScript arrives/,
  );
  for (const mode of ['wintercg', 'hono', 'fetch']) {
    const name = 'http-' + mode;
    runNode22(app, [
      join(app, 'node_modules/@openelement/create/src/cli.js'),
      name,
      '--http=' + mode,
      '--no-install',
      '--no-git',
    ]);
    const directory = join(app, name);
    await symlink(join(app, 'node_modules'), join(directory, 'node_modules'), 'dir');
    runPackageScriptsUnderNode22(directory);
    assert.match(
      await readFile(join(directory, 'dist-public/index.html'), 'utf8'),
      /Hello from an HTTP entry/,
    );
  }
}
console.log(`Typecheck, HTTP and Vite build passed. Consumer ${app}`);
