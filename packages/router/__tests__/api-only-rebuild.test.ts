import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'pathe';
import { afterAll, expect, test } from 'vitest';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import {
  GRAPH_ASSET,
  makeRouterFixture,
  runRouterBuild,
  teardownSuite,
  writeFixtureFile,
} from './browser-entry-graph-testlib.ts';

afterAll(teardownSuite);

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
  expect(oldClientFiles).toContain('client/islands/client.js');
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
  await rm(join(root, 'app', 'islands'), { recursive: true });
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
