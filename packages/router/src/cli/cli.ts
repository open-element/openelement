#!/usr/bin/env node
import { isMainModule } from './is-main-module.ts';
/**
 * @openelement/router - the `openelement` lifecycle CLI.
 *
 * One entry, two bin names, four subcommands (plus version/help). `dev`,
 * `build`, and `start` are bin-only (no app imports the lifecycle CLI) and ride
 * the same dispatcher. Each subcommand body is exactly the module it dispatches
 * to:
 *
 *   openelement dev              -> ./dev.ts (Vite dev server: SSR + HMR)
 *   openelement build            -> ./build.ts (buildApp: SSG + client phases)
 *   openelement start            -> ./start.ts (serve dist-public/ over node:http)
 *   openelement explain [target] -> ./explain.ts (canonical component/route explain)
 *   openelement doctor           -> ./doctor.ts (read-only project health checks)
 *   openelement cem [--out path] -> ./cem.ts (Custom Elements Manifest export)
 *   openelement migrate beta4    -> ./migrate.ts (Beta 3 → Beta 4 codemod)
 *   openelement publish --check  -> verify the static deployment snapshot
 *   openelement start --mode=preview
 *                                -> ./start.ts with the mode flag passed
 *                                   through (static-only; refuses a build
 *                                   with a request-time server)
 *   openelement version | --version | -v
 *                                -> the router package's own version, read
 *                                   from the installed manifest
 *
 * The manifest declares this file twice as the bin target - `openelement`
 * (the long, unambiguous spelling) and `oe` (the short alias) - and both
 * entries name the same module, so the alias is zero-behavior-difference by
 * construction: the invoked argv differs only in how the program was
 * reached, never in what it runs. Callers invoke the lifecycle commands
 * through the manifest's bin (Oros resolves that declared target).
 *
 * The dispatcher body runs only as the process's main module, so importing
 * this file (should a caller ever do that) has no effect. Each subcommand is
 * loaded lazily: `dev` and `build` pull the Vite tooling graph; `start` touches
 * no Vite or application-option code (its publish manifest records the build-time
 * CORS configuration; only a legacy manifest without that field attempts a
 * best-effort compatibility read), so version/usage paths load none of them.
 */

import process from 'node:process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { enforceNodeFloor } from './node-version.ts';

/**
 * The one usage text both the no-argument and the unknown-command paths
 * print. The alias line is documentation only: `oe` reaches this same
 * dispatcher through the manifest's second bin entry, so every command and
 * flag below answers identically under either spelling.
 */
const USAGE = [
  'Usage: openelement <command> [options]',
  'Alias: oe <command> [options] (same entry, same behavior)',
  '',
  'Commands:',
  '  dev [--port <n> | --host [h] | --strictPort | --open [path]]',
  '                         start the Vite dev server (SSR + HMR) for the',
  '                         app in the current directory',
  '  build [--diagnostics=json | --diagnostics-file=<path>]',
  '                         production build (SSG + client) into dist/; the',
  '                         diagnostics flags add a machine-readable report',
  '  start [--mode=preview] serve the built output; preview is static-only',
  '  publish --check        verify the public upload directory',
  '  explain [target] [--json]',
  '                         explain a component file, route file, route path or',
  '                         the project (liveness, tag, root, driver, bytes)',
  '  doctor [--json] [--strict]',
  '                         run read-only project health and configuration checks',
  '  cem [--out <path>] [--json]',
  '                         export a Custom Elements Manifest for live components',
  '  migrate beta4 [--dry-run] [--json] [paths...]',
  '                         run the Beta 3 -> Beta 4 codemod',
  '  version                print the router package version',
  '',
  'Options:',
  '  --version, -v          print the router package version',
  '  --help, -h             print this usage',
].join('\n');

/**
 * The CLI's own package version. The manifest is read relative to this module
 * (not the working directory): the CLI runs from an npm-installed tree, and
 * the answer must be the tree that is executing, never the cwd's. The packed
 * layout is `<pkg>/src/cli/cli.js`, so the manifest sits two levels up.
 */
function packageVersion(): string {
  const manifest = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version?: unknown };
  if (typeof manifest.version !== 'string') {
    throw new Error('[openelement] router package.json carries no version');
  }
  return manifest.version;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const [command, ...rest] = argv;
  if (command === 'dev') {
    const { runDevCli } = await import('./dev.ts');
    await runDevCli(rest);
    return;
  }
  if (command === 'build') {
    const { runBuildCli } = await import('./build.ts');
    await runBuildCli(rest);
    return;
  }
  if (command === 'start') {
    const { runServeCli } = await import('./start.ts');
    await runServeCli(rest);
    return;
  }
  if (command === 'publish') {
    const parsed = parseArgs({
      args: rest,
      strict: false,
      allowPositionals: true,
      options: { check: { type: 'boolean' } },
    });
    const onlyCheck =
      rest.length === 1 && parsed.values.check === true && parsed.positionals.length === 0;
    if (!onlyCheck) {
      console.error('Usage: oe publish --check');
      process.exit(2);
    }
    const { checkPublishOutput } = await import('../vite/internal/publish-manifest.ts');
    const { DEFAULT_OUT_DIR } = await import('../vite/internal/paths.ts');
    try {
      const { root, files } = checkPublishOutput(DEFAULT_OUT_DIR);
      console.log(`Verified ${files.size} public files in ${root}/.`);
    } catch (error) {
      const { formatError } = await import('@openelement/protocol/errors');
      console.error(formatError(error));
      process.exit(1);
    }
    return;
  }
  if (command === 'explain') {
    const { runExplainCli } = await import('./explain.ts');
    await runExplainCli(rest);
    return;
  }
  if (command === 'doctor') {
    const { runDoctorCli } = await import('./doctor.ts');
    await runDoctorCli(rest);
    return;
  }
  if (command === 'cem') {
    const { runCemCli } = await import('./cem.ts');
    await runCemCli(rest);
    return;
  }
  if (command === 'migrate') {
    const { runMigrateCli } = await import('./migrate.ts');
    runMigrateCli(rest);
    return;
  }
  const top = parseArgs({
    args: argv,
    strict: false,
    allowPositionals: true,
    options: {
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (command === 'version' || top.values.version === true) {
    console.log(packageVersion());
    process.exit(0);
  }
  if (command === 'help' || top.values.help === true) {
    console.log(USAGE);
    process.exit(0);
  }
  console.error(command === undefined ? USAGE : `Unknown command "${command}".\n\n${USAGE}`);
  process.exit(1);
}

enforceNodeFloor();

if (isMainModule(import.meta)) {
  await main();
}
