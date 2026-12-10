/**
 * @openelement/router - publish record lifecycle against the REAL build CLI
 * (audit S5-01).
 *
 * The publish record is the admission boundary for the isolated public tree.
 * These tests drive the real `oe build` in a scratch application and pin the
 * consumer contract at the failures the audit named:
 *
 *   - a completed build seals ONE complete record that every consumer verifies;
 *   - a rebuild that fails half-way leaves NO publishable record (the previous
 *     snapshot is invalidated before the phases rewrite dist) — publishing is
 *     fail-closed, never a stale snapshot;
 *   - a pipeline build (`--publish-partial`, the Site build's Router step)
 *     stages an INCOMPLETE record that external consumers refuse, and only the
 *     pipeline's final producer re-seals the complete record.
 */
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, test } from 'vitest';
import { checkPublishOutput, writePublishOutput } from '../src/vite/internal/publish-manifest.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function run(script: string, args: string[], cwd: string, timeout = 120_000) {
  return spawnSync(process.execPath, [join(repo, script), ...args], {
    cwd,
    encoding: 'utf8',
    timeout,
  });
}

/** A minimal SSG application: one server-function page, no islands. */
async function createApplication(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-publish-record-'));
  roots.push(root);
  const namespace = join(root, 'node_modules/@openelement');
  await mkdir(namespace, { recursive: true });
  for (const name of ['router', 'compiler', 'element', 'protocol']) {
    await symlink(join(repo, 'packages', name), join(namespace, name), 'junction');
  }
  await symlink(join(repo, 'node_modules/vite'), join(root, 'node_modules/vite'), 'junction');

  const files = {
    'package.json': '{"name":"publish-record-app","private":true,"type":"module"}',
    'vite.config.ts': `
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
  plugins: [openElement({ layout: false })],
});
`,
    'app/routes/index.tsx': `
import { definePage } from '@openelement/router';

export function HomePage() {
  return <main><h1 id="home">publish record fixture</h1></main>;
}

export default definePage(HomePage, { head: { title: 'publish record fixture' } });
`,
  };
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  return root;
}

/** Replace the page with one whose render throws (the build fails in Phase 3). */
async function breakPage(root: string): Promise<void> {
  await writeFile(
    join(root, 'app/routes/index.tsx'),
    `
import { definePage } from '@openelement/router';

export function HomePage() {
  throw new Error('audit S5-01 render failure');
}

export default definePage(HomePage, { head: { title: 'publish record fixture' } });
`,
  );
}

async function restorePage(root: string): Promise<void> {
  await writeFile(
    join(root, 'app/routes/index.tsx'),
    `
import { definePage } from '@openelement/router';

export function HomePage() {
  return <main><h1 id="home">publish record fixture</h1></main>;
}

export default definePage(HomePage, { head: { title: 'publish record fixture' } });
`,
  );
}

test(
  'S5-01: a failed rebuild never leaves a publishable record; the next pipeline build stages and the final producer seals',
  { timeout: 240_000 },
  async () => {
    const root = await createApplication();
    const dist = join(root, 'dist');
    const publishCheck = () => run('packages/router/src/cli/cli.ts', ['publish', '--check'], root);

    // ── A completed build seals the ONE complete record ────────────────
    const first = run('packages/router/src/cli/build.ts', [], root);
    expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
    const sealed = checkPublishOutput(dist);
    expect([...sealed.files.keys()]).toContain('index.html');
    expect(publishCheck().status).toEqual(0);

    // ── A rebuild that fails BEFORE buildStart leaves nothing to publish ─
    // A broken vite config never reaches the plugin's buildStart invalidation;
    // the CLI boundary must have dropped the previous record already.
    const configSource = await readFile(join(root, 'vite.config.ts'), 'utf8');
    await writeFile(join(root, 'vite.config.ts'), 'export default {\n');
    const brokenConfig = run('packages/router/src/cli/build.ts', [], root);
    expect(brokenConfig.status, 'the unloadable config must fail the build').not.toBe(0);
    expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');
    expect(publishCheck().status).toEqual(1);
    await writeFile(join(root, 'vite.config.ts'), configSource);
    const rebuilt = run('packages/router/src/cli/build.ts', [], root);
    expect(rebuilt.status, `${rebuilt.stdout}\n${rebuilt.stderr}`).toBe(0);
    expect(publishCheck().status).toEqual(0);

    // ── A rebuild that fails half-way leaves nothing to publish ────────
    await breakPage(root);
    const failed = run('packages/router/src/cli/build.ts', [], root);
    expect(failed.status, 'the broken page must fail the build').not.toBe(0);
    // Phase 1 already rewrote dist; the previous record must not survive to
    // certify a snapshot this failed build did not produce.
    expect(existsSync(join(dist, 'publish-manifest.json'))).toEqual(false);
    expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');
    const refused = publishCheck();
    expect(refused.status).toEqual(1);
    expect(refused.stderr + refused.stdout).toContain('publish-manifest.json');

    // ── A pipeline build stages an intermediate record consumers refuse ─
    await restorePage(root);
    const staged = run('packages/router/src/cli/build.ts', ['--publish-partial'], root);
    expect(staged.status, `${staged.stdout}\n${staged.stderr}`).toBe(0);
    const intermediate = JSON.parse(
      await readFile(join(dist, 'publish-manifest.json'), 'utf8'),
    ) as { complete: boolean };
    expect(intermediate.complete, 'a pipeline build stages an INCOMPLETE record').toEqual(false);
    expect(() => checkPublishOutput(dist)).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({
          message: expect.stringContaining('INTERMEDIATE snapshot'),
        }),
      }),
    );
    expect(publishCheck().status, 'the intermediate snapshot is not publishable').toEqual(1);

    // ── The pipeline's final producer extends the staged subset and seals ─
    const framework = checkPublishOutput(dist, { allowIncomplete: true });
    await writeFile(join(dist, 'sitemap.xml'), '<urlset></urlset>');
    writePublishOutput(dist, [...framework.files.keys(), 'sitemap.xml']);
    expect([...checkPublishOutput(dist).files.keys()]).toContain('sitemap.xml');
    expect(publishCheck().status).toEqual(0);
    await writeFile(join(root, 'vite.config.ts'), 'export default {\n');
    expect(run('packages/router/src/cli/build.ts', [], root).status).toBe(1);
    expect(publishCheck().status).toEqual(1);
  },
);

test(
  'an unloadable config revokes the previous custom output under a different Vite root',
  { timeout: 120_000 },
  async () => {
    const app = await createApplication();
    const root = join(app, 'site');
    await mkdir(root);
    await rename(join(app, 'app'), join(root, 'app'));
    const islands = join(root, 'app/islands');
    await mkdir(islands);
    await writeFile(
      join(islands, 'live-counter.tsx'),
      await readFile(join(repo, 'tests/fixtures/router-request-time/app/islands/live-counter.tsx')),
    );
    const page = join(root, 'app/routes/index.tsx');
    const source = await readFile(page, 'utf8');
    await writeFile(page, source.replace('</main>', '<live-counter /></main>'));
    const config = join(app, 'vite.config.ts');
    const customConfig = (outDir: string) => `
      import { openElement } from '@openelement/router/vite';
      export default {
        root: 'site',
        build: { outDir: ${JSON.stringify(outDir)} },
        plugins: [openElement({ layout: false, build: { outDir: ${JSON.stringify(outDir)} } })],
      };
    `;
    const build = () => run('packages/router/src/cli/build.ts', [], app);
    const dist = join(root, 'custom-output');
    await writeFile(config, customConfig('custom-output'));
    const initial = build();
    expect(initial.status, `${initial.stdout}\n${initial.stderr}`).toBe(0);
    expect(checkPublishOutput(dist).files.has('index.html')).toBe(true);

    await writeFile(config, 'export default {\n');
    const foreign = await createApplication();
    const foreignBuild = run('packages/router/src/cli/build.ts', [], foreign);
    expect(foreignBuild.status, `${foreignBuild.stdout}\n${foreignBuild.stderr}`).toBe(0);
    const foreignDist = join(foreign, 'dist');
    const locator = join(app, '.openElement/publish-output.json');
    const ownLocator = await readFile(locator);
    await writeFile(locator, JSON.stringify(await realpath(foreignDist)));
    expect(build().status).toBe(1);
    expect(checkPublishOutput(foreignDist).files.has('index.html')).toBe(true);
    await writeFile(locator, ownLocator);

    expect(build().status).toBe(1);
    expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');

    await writeFile(config, customConfig('next-output'));
    const recovered = build();
    expect(recovered.status, `${recovered.stdout}\n${recovered.stderr}`).toBe(0);
    expect(checkPublishOutput(join(root, 'next-output')).files.has('index.html')).toBe(true);
    expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');
  },
);
