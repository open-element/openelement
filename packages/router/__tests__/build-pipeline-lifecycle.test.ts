/**
 * Verifies that `buildApp()` and `open:build` orchestrate Phase 1 → Phase 2 →
 * Phase 3 via Vite 8's `buildApp` hook AFTER Phase 1's `closeBundle` completes,
 * rather than nesting `vite.build()` recursively inside `closeBundle()`.
 */

import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import type { Plugin } from 'vite';
import { buildApp, openElement } from '../src/vite/index.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

test('buildApp completes Phase 1 closeBundle before Phase 2/3 run and writes final HTML', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-build-pipeline-'));
  roots.push(root);
  await mkdir(join(root, 'app/routes'), { recursive: true });
  await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
  for (const name of ['router', 'element', 'compiler', 'protocol']) {
    await symlink(
      join(REPO_ROOT, 'packages', name),
      join(root, 'node_modules/@openelement', name),
      'dir',
    );
  }
  await symlink(join(REPO_ROOT, 'node_modules/vite'), join(root, 'node_modules/vite'), 'dir');
  await symlink(
    join(REPO_ROOT, 'packages/router/node_modules/hono'),
    join(root, 'node_modules/hono'),
    'dir',
  );
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'pipeline-probe', private: true, type: 'module' }),
  );
  await writeFile(
    join(root, 'app/routes/index.tsx'),
    `import { definePage } from '@openelement/router';
export function Home() {
  return <main>pipeline ok</main>;
}
export default definePage(Home, { head: { title: 'pipeline' } });
`,
  );

  const events: string[] = [];
  const observer: Plugin = {
    name: 'probe:lifecycle',
    buildStart() {
      events.push('phase1:buildStart');
    },
    closeBundle() {
      events.push('phase1:closeBundle');
    },
  };

  await buildApp({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [...openElement({ layout: false }), observer],
  });

  expect(events).toEqual(['phase1:buildStart', 'phase1:closeBundle']);
  const html = await readFile(join(root, 'dist/index.html'), 'utf8');
  expect(html).toContain('pipeline ok');
});
