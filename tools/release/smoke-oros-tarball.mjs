#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE =
  'Usage: node tools/release/smoke-oros-tarball.mjs <oros-tarball.tgz> [--element-tarball <tgz>]';

// Keep the import.meta.main fallback for Node releases that lack it. Mirror
// the tools/lib/is-main-module.ts fallback, including a false result when
// argv[1] is missing or cannot be resolved.
function isMainModule(meta) {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false;
  }
}

export function parseSmokeArgs(argv) {
  const options = { orosTarball: null, elementTarball: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--element-tarball') {
      const value = argv[index + 1];
      if (!value || value.startsWith('-'))
        throw new Error('--element-tarball requires a tarball path');
      options.elementTarball = value;
      index += 1;
    } else if (argument.startsWith('--element-tarball=')) {
      const value = argument.slice('--element-tarball='.length);
      if (!value) throw new Error('--element-tarball requires a tarball path');
      options.elementTarball = value;
    } else if (argument.startsWith('-')) {
      throw new Error(`Unknown option ${argument}`);
    } else if (options.orosTarball) {
      throw new Error(`Unexpected extra argument ${argument}`);
    } else {
      options.orosTarball = argument;
    }
  }
  if (!options.help && !options.orosTarball) throw new Error(`Missing the Oros tarball.\n${USAGE}`);
  return options;
}

const REQUIRED_OUTPUTS = [
  'dist/index.html',
  'dist/zh/index.html',
  'dist/guide.html',
  'dist/api.html',
  'dist/oros-theme.css',
  'dist/oros.js',
  'dist/articles.json',
  'dist/pagefind/pagefind.js',
];

export async function verifyBuiltSite(app) {
  for (const relative of REQUIRED_OUTPUTS) {
    const info = await stat(join(app, relative)).catch(() => null);
    if (!info?.isFile() || info.size === 0)
      throw new Error(`Missing or empty Oros build output: ${relative}`);
  }
  const index = await readFile(join(app, 'dist/index.html'), 'utf8');
  if (!/<title>[^<]+<\/title>/.test(index))
    throw new Error('Oros build output dist/index.html has no page title');
  if (!index.includes('<link rel="stylesheet" href="/oros-theme.css">'))
    throw new Error('Oros build output dist/index.html does not link the default theme CSS');
  const theme = await readFile(join(app, 'dist/oros-theme.css'), 'utf8');
  if (!theme.includes('.oros-layout'))
    throw new Error('Oros build output dist/oros-theme.css is not the compiled Basecoat theme');
  const articles = JSON.parse(await readFile(join(app, 'dist/articles.json'), 'utf8'));
  if (!Array.isArray(articles) || articles.length === 0)
    throw new Error('Oros build output dist/articles.json contains no articles');
}

function missingElementMessage(range) {
  const floor = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.exec(range)?.[0];
  const requirement = range ? ` matching ${range}` : '';
  const target = floor ? `@openelement/element ${floor}` : '@openelement/element';
  return [
    `@openelement/oros requires @openelement/element${requirement}, but the registry has no matching published version.`,
    `Fix: publish ${target} first, then rerun the Oros staged-tarball smoke.`,
    'For a local element candidate, pass --element-tarball <openelement-element-<version>.tgz> with a candidate build; the other dependencies still resolve from the registry.',
  ].join('\n');
}

export function missingElementDiagnosis(output) {
  const text = String(output);
  const missingLine = text
    .split(/\r?\n/)
    .find((line) => line.includes('No matching version found for @openelement/element@'));
  if (missingLine) {
    const range = missingLine.split('@openelement/element@')[1].trim().replace(/\.$/, '');
    return missingElementMessage(range);
  }
  const mentioned = /@openelement\/element@([^\s'"]+)/.exec(text);
  if (mentioned && /\b(?:E404|404|ETARGET|notarget)\b/.test(text))
    return missingElementMessage(mentioned[1].replace(/\.$/, ''));
  return null;
}

async function assertTarball(path, label) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new Error(`${label} not found: ${path}`);
}

function runNpmInstall(app, tarballs) {
  const result = spawnSync(
    'npm',
    [
      'install',
      // Fail closed when a dependency's engine range excludes the running Node
      // (for example cosmiconfig below Node 22.18) instead of only warning.
      '--engine-strict',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      ...tarballs,
    ],
    {
      cwd: app,
      encoding: 'utf8',
      env: { ...process.env, npm_config_update_notifier: 'false' },
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (result.error) throw new Error(`npm install could not start: ${result.error.message}`);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (result.status !== 0) {
    if (tarballs.length === 1) {
      const diagnosis = missingElementDiagnosis(output);
      if (diagnosis) throw new Error(diagnosis);
    }
    throw new Error(`npm install failed with exit ${result.status}:\n${output}`);
  }
  return output;
}

function runOrosCli(app, args) {
  const cli = join(app, 'node_modules/@openelement/oros/dist/cli.js');
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: app,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error)
    throw new Error(`oros ${args.join(' ')} could not start: ${result.error.message}`);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (result.status !== 0)
    throw new Error(
      `oros ${args.join(' ')} failed with exit ${result.status} on Node ${process.version}:\n${output}`,
    );
  return output;
}

const EXPORT_PROBE = `
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
const root = process.cwd();
const installed = join(root, 'node_modules/@openelement/oros');
const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
assert.equal(manifest.name, '@openelement/oros');
for (const subpath of ['./generator', './manual', './theme.css'])
  assert.ok(manifest.exports?.[subpath], 'missing package export ' + subpath);
const theme = await readFile(join(installed, manifest.exports['./theme.css']), 'utf8');
assert.ok(theme.length > 0, 'empty exported theme.css');
const generator = await import('@openelement/oros/generator');
const manual = await import('@openelement/oros/manual');
assert.equal(typeof generator.buildSite, 'function');
assert.equal(typeof manual.writeManual, 'function');
console.log('Package exports importable: generator, manual, theme.css');
`;

export async function main(argv, { log = console.log } = {}) {
  const options = parseSmokeArgs(argv);
  if (options.help) {
    log(USAGE);
    return;
  }
  const orosTarball = resolve(options.orosTarball);
  await assertTarball(orosTarball, 'Oros tarball');
  const elementTarball = options.elementTarball ? resolve(options.elementTarball) : null;
  if (elementTarball) await assertTarball(elementTarball, 'element tarball');
  const app = await mkdtemp(join(tmpdir(), 'oros-tarball-smoke-'));
  try {
    log(`Oros staged-tarball smoke on Node ${process.version} (${process.execPath})`);
    log(
      elementTarball
        ? `Installing ${orosTarball} with local ${elementTarball} in ${app}`
        : `Installing ${orosTarball} in ${app} (resolving @openelement/element from the registry)`,
    );
    await writeFile(
      join(app, 'package.json'),
      `${JSON.stringify({ private: true, type: 'module' })}\n`,
    );
    const install = runNpmInstall(
      app,
      elementTarball ? [orosTarball, elementTarball] : [orosTarball],
    );
    if (install) log(install);
    const installed = JSON.parse(
      await readFile(join(app, 'node_modules/@openelement/oros/package.json'), 'utf8'),
    );
    if (typeof installed.version !== 'string' || !installed.dependencies?.['@openelement/element'])
      throw new Error('Installed @openelement/oros manifest is missing its element dependency');
    if (JSON.stringify(installed).includes('workspace:'))
      throw new Error('Staged @openelement/oros manifest still contains a workspace dependency');

    const init = runOrosCli(app, ['init']);
    if (init) log(init);
    const build = runOrosCli(app, ['build']);
    if (build) log(build);
    await verifyBuiltSite(app);

    await writeFile(join(app, 'probe-exports.mjs'), EXPORT_PROBE);
    const probe = spawnSync(process.execPath, [join(app, 'probe-exports.mjs')], {
      cwd: app,
      encoding: 'utf8',
    });
    if (probe.error) throw new Error(`export probe could not start: ${probe.error.message}`);
    const probeOutput = `${probe.stdout ?? ''}${probe.stderr ?? ''}`.trim();
    if (probe.status !== 0)
      throw new Error(`package export probe failed with exit ${probe.status}:\n${probeOutput}`);
    if (probeOutput) log(probeOutput);

    log(
      `Oros staged-tarball smoke passed on Node ${process.version}: @openelement/oros@${installed.version} init, build, theme CSS and exports verified; temporary project removed.`,
    );
  } finally {
    await rm(app, { recursive: true, force: true });
  }
}

if (isMainModule(import.meta)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `Oros staged-tarball smoke failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
