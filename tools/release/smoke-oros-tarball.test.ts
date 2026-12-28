import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { afterEach, expect, test } from 'vitest';

const smokePath = resolve(import.meta.dirname, 'smoke-oros-tarball.mjs');
const smokeUrl = pathToFileURL(smokePath).href;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots.length = 0;
});

function runSmokeHelper(expression: string) {
  const script = [
    `import { missingElementDiagnosis, parseSmokeArgs, verifyBuiltSite } from ${JSON.stringify(smokeUrl)};`,
    `const result = await (async () => (${expression}))();`,
    `console.log(JSON.stringify(result ?? null));`,
  ].join('\n');
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
}

async function writeBuiltSite(root: string) {
  await mkdir(join(root, 'dist/pagefind'), { recursive: true });
  await mkdir(join(root, 'dist/zh'), { recursive: true });
  await writeFile(
    join(root, 'dist/index.html'),
    '<!doctype html><html lang="en"><head><title>Home</title><link rel="stylesheet" href="/oros-theme.css"></head><body></body></html>',
  );
  await writeFile(join(root, 'dist/zh/index.html'), '<!doctype html><html lang="zh"></html>');
  await writeFile(join(root, 'dist/guide.html'), '<!doctype html><title>Guide</title>');
  await writeFile(join(root, 'dist/api.html'), '<!doctype html><title>API</title>');
  await writeFile(join(root, 'dist/oros-theme.css'), '.oros-layout{display:grid}');
  await writeFile(join(root, 'dist/oros.js'), 'export const ready = true;');
  await writeFile(join(root, 'dist/articles.json'), JSON.stringify([{ href: '/index.html' }]));
  await writeFile(join(root, 'dist/pagefind/pagefind.js'), 'export {};');
}

test('the smoke CLI parses the Oros tarball and optional element tarball', () => {
  const positional = runSmokeHelper(`parseSmokeArgs(['/tmp/oros.tgz'])`);
  expect(positional.status, positional.stderr).toBe(0);
  expect(JSON.parse(positional.stdout)).toEqual({
    orosTarball: '/tmp/oros.tgz',
    elementTarball: null,
    help: false,
  });

  const flagged = runSmokeHelper(
    `parseSmokeArgs(['--element-tarball', '/tmp/element.tgz', '/tmp/oros.tgz'])`,
  );
  expect(flagged.status, flagged.stderr).toBe(0);
  expect(JSON.parse(flagged.stdout)).toEqual({
    orosTarball: '/tmp/oros.tgz',
    elementTarball: '/tmp/element.tgz',
    help: false,
  });

  const inline = runSmokeHelper(
    `parseSmokeArgs(['/tmp/oros.tgz', '--element-tarball=/tmp/element.tgz'])`,
  );
  expect(inline.status, inline.stderr).toBe(0);
  expect(JSON.parse(inline.stdout)).toEqual({
    orosTarball: '/tmp/oros.tgz',
    elementTarball: '/tmp/element.tgz',
    help: false,
  });

  const help = runSmokeHelper(`parseSmokeArgs(['--help'])`);
  expect(help.status, help.stderr).toBe(0);
  expect(JSON.parse(help.stdout)).toEqual({
    orosTarball: null,
    elementTarball: null,
    help: true,
  });
});

test('the smoke CLI reports usage errors locally without touching the registry', () => {
  const missing = spawnSync(process.execPath, [smokePath], { encoding: 'utf8' });
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain('Usage: node tools/release/smoke-oros-tarball.mjs');

  const help = spawnSync(process.execPath, [smokePath, '--help'], { encoding: 'utf8' });
  expect(help.status).toBe(0);
  expect(help.stdout).toContain('Usage: node tools/release/smoke-oros-tarball.mjs');

  const absent = spawnSync(process.execPath, [smokePath, '/tmp/missing-oros-candidate.tgz'], {
    encoding: 'utf8',
  });
  expect(absent.status).toBe(1);
  expect(absent.stderr).toContain('missing-oros-candidate.tgz');
});

test('an unpublished element dependency fails with an actionable publish-first message', () => {
  const result = runSmokeHelper(
    `missingElementDiagnosis(${JSON.stringify(
      [
        'npm error code ETARGET',
        'npm error notarget No matching version found for @openelement/element@>=1.0.0-beta.3.',
        'npm error notarget In most cases you or one of your dependencies are requesting a package version that does not exist.',
      ].join('\n'),
    )})`,
  );
  expect(result.status, result.stderr).toBe(0);
  const message = JSON.parse(result.stdout) as string;
  expect(message).toContain('publish @openelement/element 1.0.0-beta.3 first');
  expect(message).toContain('--element-tarball');

  const unrelated = runSmokeHelper(
    `missingElementDiagnosis('npm error code EACCES\\nnpm error permission denied')`,
  );
  expect(unrelated.status, unrelated.stderr).toBe(0);
  expect(JSON.parse(unrelated.stdout)).toBeNull();
});

test('the smoke script verifies the built site and rejects missing or empty outputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-oros-smoke-unit-'));
  roots.push(root);
  await writeBuiltSite(root);
  const success = runSmokeHelper(
    `verifyBuiltSite(${JSON.stringify(root)}).then(() => ({ ok: true }), (error) => ({ ok: false, message: error.message }))`,
  );
  expect(success.status, success.stderr).toBe(0);
  expect(JSON.parse(success.stdout)).toEqual({ ok: true });

  await unlink(join(root, 'dist/oros-theme.css'));
  const missingTheme = runSmokeHelper(
    `verifyBuiltSite(${JSON.stringify(root)}).then(() => ({ ok: true }), (error) => ({ ok: false, message: error.message }))`,
  );
  expect(missingTheme.status, missingTheme.stderr).toBe(0);
  expect(JSON.parse(missingTheme.stdout)).toMatchObject({
    ok: false,
    message: expect.stringContaining('oros-theme.css'),
  });

  await writeBuiltSite(root);
  await writeFile(join(root, 'dist/index.html'), '');
  const emptyIndex = runSmokeHelper(
    `verifyBuiltSite(${JSON.stringify(root)}).then(() => ({ ok: true }), (error) => ({ ok: false, message: error.message }))`,
  );
  expect(emptyIndex.status, emptyIndex.stderr).toBe(0);
  expect(JSON.parse(emptyIndex.stdout)).toMatchObject({
    ok: false,
    message: expect.stringContaining('dist/index.html'),
  });
});

test('the smoke script installs the staged tarball and runs the CLI with process.execPath', async () => {
  const source = await readFile(smokePath, 'utf8');
  expect(source).toContain("join(app, 'node_modules/@openelement/oros/dist/cli.js')");
  expect(source).toContain('process.execPath');
  expect(source).toContain("'--ignore-scripts'");
  expect(source).toContain("'--no-audit'");
  expect(source).toContain("'--no-fund'");
  expect(source).toContain('--element-tarball');
  expect(source).toContain('rm(app');
  expect(source).toContain('dist/index.html');
  expect(source).toContain('dist/oros-theme.css');
});

test('the Oros release qualify job smoke-installs the staged tarball on Node 22.12 before upload', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/oros-release.yml', import.meta.url),
    'utf8',
  );
  const parsed = parse(workflow) as {
    jobs?: Record<
      string,
      {
        steps?: Array<{
          name?: string;
          id?: string;
          uses?: string;
          run?: string;
          if?: string;
          env?: Record<string, string>;
        }>;
      }
    >;
  };
  const steps = parsed.jobs?.qualify?.steps ?? [];
  const stageIndex = steps.findIndex((step) => step.id === 'stage');
  const smokeIndex = steps.findIndex((step) =>
    step.run?.includes('tools/release/smoke-oros-tarball.mjs'),
  );
  const uploadIndex = steps.findIndex((step) => step.uses?.startsWith('actions/upload-artifact@'));
  expect(stageIndex).toBeGreaterThanOrEqual(0);
  expect(smokeIndex).toBeGreaterThan(stageIndex);
  expect(uploadIndex).toBeGreaterThan(smokeIndex);
  const smoke = steps[smokeIndex]!;
  expect(smoke.run).toContain(
    'npm exec --yes --package=node@22.12.0 -- node tools/release/smoke-oros-tarball.mjs "$OROS_TARBALL"',
  );
  expect(smoke.env?.OROS_TARBALL).toBe('${{ steps.stage.outputs.archive }}');
  expect(smoke.if).toBeUndefined();
});
