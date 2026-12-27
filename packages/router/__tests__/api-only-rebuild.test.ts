import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'pathe';
import { afterAll, expect, test } from 'vitest';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import {
  GRAPH_ASSET,
  ISLAND_CLASS,
  makeRouterFixture,
  runRouterBuild,
  islandSource,
  teardownSuite,
  writeFixtureFile,
} from './browser-entry-graph-testlib.ts';

afterAll(teardownSuite);

const entryPattern = /^client\/islands\/client-[\w-]{8}\.js$/;

test('an API-only build retires its previous client output with emptyOutDir disabled', async () => {
  const root = await makeRouterFixture();
  const config = join(root, 'vite.config.ts');
  await writeFixtureFile(
    config,
    (await readFile(config, 'utf8')).replace(
      "base: '/'",
      "base: '/', build: { emptyOutDir: false }",
    ),
  );
  const dist = join(root, 'dist');
  const evidence = join(root, '.openElement', 'build-artifacts.json');
  const publicFile = 'client/assets/author-note.txt';

  const interactive = await runRouterBuild(root);
  expect(interactive.code, interactive.output).toBe(0);
  const oldClientFiles = [...checkPublishOutput(dist).files.keys()].filter((file) =>
    file.startsWith('client/'),
  );
  expect(oldClientFiles).toContainEqual(expect.stringMatching(entryPattern));
  expect(oldClientFiles.some((file) => file.endsWith('.css'))).toBe(true);
  const oldClientBytes = await Promise.all(
    oldClientFiles.map((path) => readFile(join(dist, path))),
  );
  const previousReports = [GRAPH_ASSET, '.vite/manifest.json'];
  for (const report of previousReports) expect(existsSync(join(dist, 'client', report))).toBe(true);

  const manualFile = 'client/islands/author-note.js';
  await writeFixtureFile(join(dist, manualFile), 'export const author = 1;');
  const privateNote = 'client/.vite/author-note.txt';
  await writeFixtureFile(join(dist, privateNote), 'private note');
  await writeFixtureFile(join(root, 'public', publicFile), 'public note');
  await rm(join(root, 'app', 'routes', 'index.tsx'));
  await rm(join(root, 'app', 'components'), { recursive: true });
  await writeFixtureFile(
    join(root, 'app', 'routes', 'api', 'probe.ts'),
    "export default { GET: () => new Response('api only') };",
  );

  const rebuilt = await runRouterBuild(root);
  expect(rebuilt.code, rebuilt.output).toBe(0);
  expect(rebuilt.output).not.toContain('[2/3] Client island build');
  const rebuiltEvidence = await readFile(evidence, 'utf8');
  const rebuiltPublish = [...checkPublishOutput(dist).files.keys()];
  for (const path of previousReports)
    expect(existsSync(join(dist, 'client', path)), path).toBe(false);
  expect(await Promise.all(oldClientFiles.map((path) => readFile(join(dist, path))))).toEqual(
    oldClientBytes,
  );
  await expect(readFile(join(dist, publicFile), 'utf8')).resolves.toBe('public note');
  await expect(readFile(join(dist, manualFile), 'utf8')).resolves.toBe('export const author = 1;');
  await expect(readFile(join(dist, privateNote), 'utf8')).resolves.toBe('private note');
  expect(rebuiltPublish).toEqual([publicFile]);
  expect(JSON.parse(rebuiltEvidence)).toMatchObject({
    clientAssets: [],
    pages: [],
    manifest: { routes: [{ kind: 'api', path: '/api/probe' }] },
  });

  await rm(dist, { recursive: true });
  const clean = await runRouterBuild(root);
  expect(clean.code, clean.output).toBe(0);
  expect([...checkPublishOutput(dist).files.keys()]).toEqual(rebuiltPublish);
  expect(await readFile(evidence, 'utf8')).toEqual(rebuiltEvidence);
  const report = /build manifest: phase 3 .*$/m;
  expect(clean.output.match(report)?.[0]).toContain('JS 0 B (gzip 0 B)');
  expect(rebuilt.output.match(report)?.[0]).toBe(clean.output.match(report)?.[0]);
}, 120_000);

test('an API-only rebuild retains public and working client files when a dormant SSR island still needs CSS', async () => {
  const root = await makeRouterFixture();
  const config = join(root, 'vite.config.ts');
  await writeFixtureFile(
    config,
    (await readFile(config, 'utf8')).replace(
      "base: '/'",
      "base: '/', build: { emptyOutDir: false }",
    ),
  );
  const dist = join(root, 'dist');
  const evidence = join(root, '.openElement', 'build-artifacts.json');
  const clientBudget = /^.*build manifest: phase 3 .*?\| (JS .*?\)) \|/m;
  await writeFixtureFile(
    join(root, 'app/components/probe-counter.tsx'),
    islandSource('idle', true, true),
  );

  const interactive = await runRouterBuild(root);
  expect(interactive.code, interactive.output).toBe(0);
  const interactivePublish = checkPublishOutput(dist).files;
  expect(interactivePublish.has('index.html')).toBe(true);
  expect([...interactivePublish.keys()]).toContainEqual(expect.stringMatching(entryPattern));
  const unownedHtml = '<probe-counter></probe-counter>';
  await writeFixtureFile(join(dist, 'host-note.html'), unownedHtml);
  await writeFixtureFile(join(dist, 'client/islands/author-note.js'), 'working file');
  await writeFixtureFile(join(root, 'public/client/assets/author-note.txt'), 'public file');

  await rm(join(root, 'app/routes/index.tsx'));
  await writeFixtureFile(
    join(root, 'app/routes/api/probe.ts'),
    "export default { GET: () => new Response('api only') };",
  );
  const first = await runRouterBuild(root);
  expect(first.code, first.output).toBe(0);
  expect(first.output.match(clientBudget)?.[1], first.output).toBe('JS 0 B (gzip 0 B)');
  const produced = [...checkPublishOutput(dist).files.keys()];
  expect(produced).toContain('client/assets/author-note.txt');
  expect(produced.some((path) => path.endsWith('.css'))).toBe(true);
  expect(produced.some((path) => path.endsWith('.js') || path.endsWith('.html'))).toBe(false);
  const firstEvidence = await readFile(evidence, 'utf8');
  expect(JSON.parse(firstEvidence)).toMatchObject({
    pages: [],
    manifest: { routes: [{ kind: 'api', path: '/api/probe' }] },
  });
  await expect(readFile(join(dist, 'host-note.html'), 'utf8')).resolves.toBe(unownedHtml);
  await expect(readFile(join(dist, 'client/islands/author-note.js'), 'utf8')).resolves.toBe(
    'working file',
  );
  await expect(readFile(join(dist, 'client/assets/author-note.txt'), 'utf8')).resolves.toBe(
    'public file',
  );
  expect(existsSync(join(dist, 'index.html'))).toBe(false);

  const second = await runRouterBuild(root);
  expect(second.code, second.output).toBe(0);
  expect(second.output.match(clientBudget)?.[1], second.output).toBe('JS 0 B (gzip 0 B)');
  expect([...checkPublishOutput(dist).files.keys()]).toEqual(produced);
  await expect(readFile(evidence, 'utf8')).resolves.toBe(firstEvidence);

  await rm(dist, { recursive: true });
  const clean = await runRouterBuild(root);
  expect(clean.code, clean.output).toBe(0);
  expect(clean.output.match(clientBudget)?.[1], clean.output).toBe('JS 0 B (gzip 0 B)');
  expect([...checkPublishOutput(dist).files.keys()]).toEqual(produced);
  await expect(readFile(evidence, 'utf8')).resolves.toBe(firstEvidence);
}, 120_000);

test('current public and Vite entry HTML can each reach an island without page routes', async () => {
  const root = await makeRouterFixture();
  const config = join(root, 'vite.config.ts');
  await writeFixtureFile(
    config,
    (await readFile(config, 'utf8')).replace(
      "base: '/'",
      "base: '/', build: { emptyOutDir: false }",
    ),
  );
  await writeFixtureFile(
    join(root, 'app/routes/retired.tsx'),
    await readFile(join(root, 'app/routes/index.tsx'), 'utf8'),
  );
  const initial = await runRouterBuild(root);
  expect(initial.code, initial.output).toBe(0);
  const dist = join(root, 'dist');
  const oldManifests = [...checkPublishOutput(dist).files.keys()].filter((path) =>
    path.startsWith('island-manifests/'),
  );
  expect(oldManifests).toHaveLength(2);
  const ambient =
    '<!doctype html><html><head></head><body><probe-counter></probe-counter></body></html>';
  await writeFixtureFile(join(dist, 'host-note.html'), ambient);
  await writeFixtureFile(join(dist, '404/index.html'), ambient);
  await writeFixtureFile(
    config,
    (await readFile(config, 'utf8'))
      .replace(
        'emptyOutDir: false',
        "emptyOutDir: false, rollupOptions: { input: ['vite-page.html'] }",
      )
      .replace(
        'layout: false',
        'layout: false, middleware: { csp: { policy: "default-src \'self\'" } }',
      ),
  );
  await rm(join(root, 'app/routes/index.tsx'));
  await rm(join(root, 'app/routes/retired.tsx'));
  await writeFixtureFile(
    join(root, 'app/routes/api/probe.ts'),
    "export default { GET: () => new Response('api only') };",
  );
  await writeFixtureFile(
    join(root, 'app/components/vite-counter.tsx'),
    ISLAND_CLASS.replace("tag: 'probe-counter'", "tag: 'vite-counter'"),
  );
  for (const [path, tag] of [
    ['public/index.html', 'probe-counter'],
    ['vite-page.html', 'vite-counter'],
  ] as const) {
    await writeFixtureFile(
      join(root, path),
      `<!doctype html><html><head></head><body><${tag}></${tag}></body></html>`,
    );
  }

  const preflight = await runRouterBuild(root);
  expect(preflight.code, preflight.output).toBe(0);
  const collision = [...checkPublishOutput(dist).files.keys()].find((path) =>
    entryPattern.test(path),
  )!;
  expect(collision).toBeDefined();
  await writeFixtureFile(join(root, 'public', collision), 'author output');
  const failed = await runRouterBuild(root);
  expect(failed.code, failed.output).not.toBe(0);
  expect(failed.output).toContain(`Client build conflicts with public output at ${collision}`);
  await expect(readFile(join(dist, collision), 'utf8')).resolves.toBe('author output');
  expect(existsSync(join(dist, 'publish-manifest.json'))).toBe(false);
  await rm(join(root, 'public', collision));

  const result = await runRouterBuild(root);
  expect(result.code, result.output).toBe(0);
  const publicFiles = checkPublishOutput(dist).files;
  for (const name of ['index.html', 'vite-page.html', collision]) {
    expect(publicFiles.has(name), name).toBe(true);
  }
  for (const name of ['index.html', 'vite-page.html']) {
    expect(await readFile(join(dist, name), 'utf8')).toContain(
      'http-equiv="Content-Security-Policy"',
    );
  }
  const manifests = await Promise.all(
    [...publicFiles.keys()]
      .filter((name) => name.startsWith('island-manifests/'))
      .map(async (name) => JSON.parse(await readFile(join(root, 'dist-public', name), 'utf8'))),
  );
  expect(manifests).toHaveLength(2);
  for (const [route, tagName] of [
    ['/', 'probe-counter'],
    ['/vite-page', 'vite-counter'],
  ] as const) {
    const manifest = manifests.find((item) => item.route === route);
    expect(manifest).toMatchObject({ islands: [{ tagName, chunkUrl: expect.any(String) }] });
    expect(publicFiles.has(manifest.islands[0].chunkUrl.slice(1))).toBe(true);
  }
  for (const old of oldManifests.filter((path) => !publicFiles.has(path))) {
    expect(existsSync(join(dist, old))).toBe(false);
  }
  expect(existsSync(join(dist, 'retired/index.html'))).toBe(false);
  for (const path of ['host-note.html', '404/index.html']) {
    await expect(readFile(join(dist, path), 'utf8')).resolves.toBe(ambient);
    expect(publicFiles.has(path)).toBe(false);
  }
}, 120_000);

test('changing only a lazy module versions the entry referenced by the document', async () => {
  const root = await makeRouterFixture();
  async function build() {
    const result = await runRouterBuild(root);
    expect(result.code, result.output).toBe(0);
    const output = checkPublishOutput(join(root, 'dist'));
    const html = await readFile(join(output.root, 'index.html'), 'utf8');
    const path = html.match(/src="\/(client\/islands\/client[^"]*\.js)"/)?.[1];
    expect(path).toBeDefined();
    expect(output.files.has(path!)).toBe(true);
    return { path: path!, files: output.files };
  }
  const previous = await build();
  await writeFixtureFile(
    join(root, 'app/utils/probe-lazy.ts'),
    'export function run() { console.info("changed"); }',
  );
  const current = await build();
  expect(current.path).not.toBe(previous.path);
  expect(current.files.has(previous.path)).toBe(false);
  expect(current.files.get(current.path)?.cacheControl).toContain('immutable');
}, 60000);
