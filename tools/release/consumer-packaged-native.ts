import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { assertPackedAppBoundaries } from './consumer-packaged-graphs.ts';
import {
  BUILD_TIMEOUT_MS,
  TYPES_TIMEOUT_MS,
  assertRouterPeersAbsent,
  repoRoot,
  runProcess,
  runPackedBrowsers,
} from './consumer-packaged-process.ts';
import {
  assertIncludes,
  editConsumerSource,
  pollDevPage,
  withServer,
} from './consumer-packaged-server.ts';
import {
  installPacked,
  consumerCompilerOptions,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';

const homeMarkers = [
  '<index-page',
  'shadowrootmode="open"',
  'id="home-marker"',
  'app-flow-native home',
  'build-count=2',
];

async function verifyAppFlow(tmp: string, url: string, dev = false) {
  await runPackedBrowsers(
    'tests/fixtures/router-native-framework',
    'e2e:browsers',
    url,
    join(tmp, 'browser-results'),
    { args: ['app-flow.spec.ts', '--grep', '@packed'], variant: dev ? 'dev' : 'production' },
  );
}

async function devSession(tmp: string): Promise<void> {
  const label = `packed-app-native dev server`;
  const devArgs = (port: number): string[] => [
    'dev',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ];
  await withServer(
    label,
    'dev',
    devArgs,
    tmp,
    async (baseUrl) => {
      await verifyAppFlow(tmp, baseUrl, true);

      // Restore both edits before building the production app.
      const edits = {
        componentFile: 'app/components/page-notes-index.tsx',
        componentFrom: '<h1>app-flow-native notes</h1>',
        componentTo: '<h1>app-flow-native notes (dev edit)</h1>',
        routeFile: 'app/routes/notes/index.tsx',
        routeFrom: 'note-count=',
        routeTo: 'note-total=',
        probePath: '/notes',
      };
      const componentOriginal = readFileSync(join(tmp, edits.componentFile), 'utf8');
      const routeOriginal = readFileSync(join(tmp, edits.routeFile), 'utf8');
      try {
        editConsumerSource(tmp, edits.componentFile, edits.componentFrom, edits.componentTo);
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { present: [edits.componentTo], absent: [edits.componentFrom] },
          'dev feedback: component edit',
        );
        editConsumerSource(tmp, edits.routeFile, edits.routeFrom, edits.routeTo);
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { present: [edits.routeTo], absent: [edits.routeFrom] },
          'dev feedback: route module edit',
        );

        // 4. A broken edit must surface as a server error — never disguised as
        //    success or as stale last-good content.
        writeFileSync(
          join(tmp, edits.componentFile),
          `${componentOriginal}\nexport const __devBroken = ;\n`,
        );
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { status: 500, absent: [edits.componentTo] },
          'dev error visibility: broken component edit',
        );
        writeFileSync(join(tmp, edits.componentFile), componentOriginal);
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { present: [edits.componentFrom] },
          'dev recovery after revert',
        );
      } finally {
        writeFileSync(join(tmp, edits.componentFile), componentOriginal);
        writeFileSync(join(tmp, edits.routeFile), routeOriginal);
      }
    },
    'npm',
  );

  // 5. Stop lifecycle: the port must be freed, and a fresh boot must serve.
  await withServer(
    `${label} (restart)`,
    'dev',
    devArgs,
    tmp,
    async (baseUrl) => {
      await pollDevPage(baseUrl, '/', { present: [homeMarkers[0]] }, 'dev restart');
    },
    'npm',
  );
}

async function install(
  tmp: string,
  tarballs: Awaited<ReturnType<typeof resolvePackedAppTarballs>>,
) {
  const pinnedTarballs = packedFileSpecs(tarballs);
  writeFileSync(
    join(tmp, 'package.json'),
    formatJson({
      name: `openelement-packed-app-consumer-native`,
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite',
        check: 'tsc --noEmit',
        build: 'node node_modules/@openelement/router/src/cli/build.js',
        start: 'node node_modules/@openelement/router/src/cli/start.js',
      },
      dependencies: {
        ...pinnedTarballs,
        vite: ROOT_DEV_PINS.vite,
      },
      overrides: {
        ...pinnedTarballs,
      },
      devDependencies: {
        typescript: ROOT_DEV_PINS.typescript,
      },
    }),
  );
  writeFileSync(
    join(tmp, 'tsconfig.json'),
    formatJson({ compilerOptions: consumerCompilerOptions, include: ['app', 'vite.config.ts'] }),
  );

  await installPacked(tmp, tarballs);
  assertRouterPeersAbsent(tmp, ['@hono/vite-dev-server', 'hono']);

  // Copy only the authored application and Vite config; the scratch
  // consumer supplies its own package graph, scripts and typecheck config.
  const fixture = join(repoRoot, 'tests', 'fixtures', 'router-native-framework');
  await cp(join(fixture, 'app'), join(tmp, 'app'), { recursive: true });
  await cp(join(fixture, 'vite.config.ts'), join(tmp, 'vite.config.ts'));
}

async function checkNativePeers(tmp: string) {
  const code = 'OE_ADAPTER_NATIVE_PEER_MISSING';
  const cli = 'node_modules/@openelement/router/src/cli/cli.js';
  for (const [name, command] of [
    ['@openelement/compiler', 'npm install --save-dev @openelement/compiler'],
    ['@openelement/element', 'npm install @openelement/element'],
  ] as const) {
    const path = join(tmp, 'node_modules', name);
    const hidden = join(tmp, 'removed-peer');
    await rename(path, hidden);
    try {
      assertRouterPeersAbsent(tmp, [name]);
      for (const args of [['dev'], ['build', '--diagnostics-file=peer.json']]) {
        const result = await runProcess('node', [cli, ...args], tmp, { timeoutMs: 30000 });
        if (
          result.success ||
          result.timedOut ||
          !result.output.includes('[' + code + ']') ||
          !result.output.includes(command)
        )
          throw new Error(`Expected oe ${args[0]} to diagnose missing ${name}: ${result.output}`);
      }
      const report = JSON.parse(readFileSync(join(tmp, 'peer.json'), 'utf8'));
      if (
        report.ok !== false ||
        report.diagnostics.length !== 1 ||
        report.diagnostics[0].code !== code ||
        !report.diagnostics[0].hint.includes(command)
      )
        throw new Error(`Build report disagrees with CLI for missing ${name}`);
      console.log('Packed Native dev and build diagnosed missing ' + name);
    } finally {
      await rename(hidden, path);
    }
  }
}

async function qualifyNotes() {
  const tarballs = await resolvePackedAppTarballs();
  // Vite's watcher needs the long path when Windows TEMP uses an 8.3 alias.
  const tmp = await mkdtemp(
    join(realpathSync.native(tmpdir()), 'openelement-packaged-app-native-'),
  );
  try {
    await install(tmp, tarballs);
    await checkNativePeers(tmp);
    const check = await runProcess('npm', ['run', 'check'], tmp, {
      timeoutMs: TYPES_TIMEOUT_MS,
    });
    if (!check.success) {
      throw new Error(`Packed consumer typecheck failed:\n${check.output}`);
    }

    // Edit and restore the scratch sources before the production build.
    await devSession(tmp);
    const build = await runProcess('npm', ['run', 'build'], tmp, {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    if (!build.success) {
      throw new Error(`Packed app consumer SSG build failed:\n${build.output}`);
    }
    // A green exit alone is not enough: the request-time server entry and
    // the prerendered home page must actually exist (the app has dynamic
    // routes, so a build that skips the server bundle is a failure).
    const serverEntry = join(tmp, 'dist', 'server', 'index.js');
    if (!existsSync(serverEntry)) {
      throw new Error(`Build emitted no request-time server entry: ${serverEntry}`);
    }
    const indexHtmlPath = join(tmp, 'dist', 'index.html');
    if (!existsSync(indexHtmlPath)) {
      throw new Error(`Build emitted no prerendered page: ${indexHtmlPath}`);
    }
    const html = readFileSync(indexHtmlPath, 'utf8');
    for (const marker of homeMarkers) {
      assertIncludes(html, marker, 'prerendered dist/index.html');
    }

    console.log(await assertPackedAppBoundaries(tmp));
    await withServer(
      'packed native app',
      'start',
      () => [],
      tmp,
      (url) => verifyAppFlow(tmp, url),
      'npm',
    );
    console.log('Packed native app passed for ' + PACKAGE_VERSION);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await qualifyNotes();
