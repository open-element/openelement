/**
 * published-consumer-create-alias.ts — the offline `npm create @openelement`
 * initializer-alias probe (`--prepublish-alias`) of
 * tools/release/published-consumer-qualification.ts.
 *
 * It proves what CAN be proven before the version exists on the registry —
 * the packed tarball's initializer alias mapping and the exec-form handoff —
 * and names what cannot.
 */

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readPackages } from '../lib/package-graph.ts';
import { extractTarGz } from '../repo/tarball-inspect.ts';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { runWithOutput } from '../lib/process.ts';
import { CREATE_BIN } from './npm-manifest.ts';
import { tail } from './published-consumer-options.ts';

const CREATE_ALIAS_SCOPE = '@openelement';
const CREATE_ALIAS_PACKAGE = '@openelement/create';

export interface CreateAliasProbeOptions {
  /** The packed @openelement/create tarball under qualification. */
  tarball: string;
  /** Repository root; defaults to the current working directory. */
  repoRoot?: string;
}

export interface CreateAliasProbeEvidence {
  version: string;
  /** `@openelement/create`, the package npm's bare-scope alias resolved to. */
  aliasPackage: string;
  /** The offline resolution failure line proving the alias mapping. */
  aliasResolutionEvidence: string;
  /** Recorded limitation: the alias itself needs the registry. */
  aliasExecution: string;
  /** The equivalent npm-exec spelling that ran the candidate offline. */
  execCommand: string[];
  execBin: string;
  generatedApp: string;
  /** The packed CLI's printed usage line, equal to the canonical command. */
  usageLine: string;
}

/**
 * Qualify the create initializer surface offline from a packed tarball:
 * alias resolution (cold-cache `npm create`), equivalent exec of the candidate
 * artifact, packed-CLI invocation and printed usage. Throws on any mismatch;
 * returns the evidence when the coverable layers hold.
 */
export async function probeCreateInitializerAlias(
  options: CreateAliasProbeOptions,
): Promise<CreateAliasProbeEvidence> {
  const repoRoot = resolve(options.repoRoot ?? process.cwd());
  const tarball = resolve(options.tarball);
  if (!existsSync(tarball)) {
    throw new Error(
      `packed create tarball missing at ${tarball}; run the tools-release pack first`,
    );
  }
  const root = await mkdtemp(join(tmpdir(), 'openelement-create-alias-'));
  // The cache lives inside the probe tree and starts empty: `--offline` can
  // then only answer from cache, so a registry resolution must fail as a
  // cache miss instead of silently qualifying a previously cached copy.
  const cache = join(root, 'npm-cache');
  // npm's own flags travel before `--`; everything after it belongs to the
  // initializer bin.
  const offlineFlags = ['--cache', cache, '--offline', '--no-audit', '--no-fund'];
  const npmRun = (args: string[], cwd: string) => runWithOutput('npm', args, { cwd });
  try {
    // 1. Alias resolution, offline: the failure must name the package npm's
    //    bare-scope initializer alias maps to.
    const aliasCwd = join(root, 'alias-resolution');
    await mkdir(aliasCwd);
    const alias = await npmRun(
      ['create', CREATE_ALIAS_SCOPE, 'alias-resolution-app', '--yes', ...offlineFlags],
      aliasCwd,
    );
    const aliasOutput = `${alias.stdout}\n${alias.stderr}`;
    if (alias.success) {
      throw new Error(
        `npm create ${CREATE_ALIAS_SCOPE} succeeded against a cold offline cache; the offline ` +
          'alias probe proves nothing (a candidate copy was cached?)',
      );
    }
    // npm reports the packument it tried to fetch; accept the encoded and the
    // plain spelling of the resolved package.
    const resolutionLine = aliasOutput
      .split('\n')
      .find(
        (line) =>
          line.includes(`${CREATE_ALIAS_SCOPE}%2fcreate`) || line.includes(CREATE_ALIAS_PACKAGE),
      );
    if (resolutionLine === undefined) {
      throw new Error(
        `npm create ${CREATE_ALIAS_SCOPE} did not resolve to ${CREATE_ALIAS_PACKAGE}; the ` +
          `initializer alias mapping changed:\n${tail(aliasOutput)}`,
      );
    }
    if (existsSync(join(aliasCwd, 'alias-resolution-app'))) {
      throw new Error(
        'the offline alias probe generated an app; it cannot stand as a resolution-only proof',
      );
    }

    // 2. Equivalent execution of the candidate artifact, through the same
    //    install-and-run mechanism npm's own init uses.
    const execBin = Object.keys(CREATE_BIN).sort()[0]!;
    const execCwd = join(root, 'exec');
    await mkdir(execCwd);
    const execCommand = [
      'exec',
      '--yes',
      `--package=${tarball}`,
      ...offlineFlags,
      '--',
      execBin,
      'alias-exec-app',
      '--no-install',
    ];
    const exec = await npmRun(execCommand, execCwd);
    const execOutput = `${exec.stdout}\n${exec.stderr}`;
    if (!exec.success) {
      throw new Error(
        'npm exec from the packed create tarball failed; the candidate artifact cannot run ' +
          `through the initializer exec form:\n${tail(execOutput)}`,
      );
    }
    const generatedApp = join(execCwd, 'alias-exec-app');
    if (!existsSync(join(generatedApp, 'package.json'))) {
      throw new Error(`the npm exec form generated no app at ${generatedApp}`);
    }
    if (!execOutput.includes(`${CREATE_ALIAS_PACKAGE} ${PACKAGE_VERSION}`)) {
      throw new Error(
        `the generated app handoff box does not name ${CREATE_ALIAS_PACKAGE} ${PACKAGE_VERSION}; ` +
          `a stale or foreign artifact answered the exec:\n${tail(execOutput)}`,
      );
    }

    // 3. The packed CLI as a file, plus its printed usage text.
    const extractDir = join(root, 'extract');
    await mkdir(extractDir);
    // The npm-tarball family has ONE reader (audit S4-09): the packed CLI is
    // materialized from the shipped member bytes, never by a second engine.
    await extractTarGz(await readFile(tarball), extractDir);
    const packedCli = join(extractDir, 'package', 'src', 'cli.js');
    const usage = await runWithOutput('node', [packedCli], { cwd: root });
    const usageOutput = `${usage.stdout}\n${usage.stderr}`;
    if (usage.success) {
      throw new Error(
        'the packed CLI no-argument usage path exited 0; exit 1 is its documented code',
      );
    }
    const { createInstallCommand } = (await import(
      pathToFileURL(join(repoRoot, 'packages', 'create', 'src', 'install-command.ts')).href
    )) as { createInstallCommand: () => string };
    const canonical = createInstallCommand().trim();
    const printed = usageOutput
      .split('\n')
      .find((line) => line.includes('@openelement'))
      ?.replace(/^Usage \(Alpha\): /, '')
      .trim();
    if (printed !== canonical) {
      throw new Error(
        'the packed CLI does not print the canonical install command:\n' +
          `    printed:   ${printed ?? '(none)'}\n    canonical: ${canonical}`,
      );
    }

    return {
      aliasExecution:
        'not offline-coverable: npm resolves the alias from the registry and the candidate version ' +
        'is unpublished before the release; the published starter qualification runs the real npm create alias',
      aliasPackage: CREATE_ALIAS_PACKAGE,
      aliasResolutionEvidence: resolutionLine.trim(),
      execBin,
      execCommand,
      generatedApp,
      usageLine: printed,
      version: PACKAGE_VERSION,
    };
  } finally {
    await rm(root, { recursive: true }).catch(() => undefined);
  }
}

/** The packed create tarball this checkout's pack run writes. */
async function defaultCreateTarball(): Promise<string> {
  const packages = await readPackages();
  const create = packages.find((pkg) => pkg.name === CREATE_ALIAS_PACKAGE);
  if (create === undefined) {
    throw new Error(`${CREATE_ALIAS_PACKAGE} is not in the workspace package graph`);
  }
  const path = tarballPath(create);
  if (!existsSync(path)) {
    throw new Error(`packed tarball missing at ${path}; run the tools-release pack dry-run first`);
  }
  return path;
}

export async function prepublishAliasMain(args: readonly string[]): Promise<void> {
  const tarballIndex = args.indexOf('--tarball');
  const explicit = tarballIndex >= 0 ? args[tarballIndex + 1] : undefined;
  if (tarballIndex >= 0 && explicit === undefined) {
    throw new Error('--tarball requires a path argument');
  }
  const tarball = explicit ?? (await defaultCreateTarball());
  const evidence = await probeCreateInitializerAlias({ tarball });
  console.log(`[create-alias] npm create ${CREATE_ALIAS_SCOPE} -> ${evidence.aliasPackage}`);
  console.log(`[create-alias]   offline resolution: ${evidence.aliasResolutionEvidence}`);
  console.log(`[create-alias] alias execution: ${evidence.aliasExecution}`);
  console.log(`[create-alias] equivalent exec: npm ${evidence.execCommand.join(' ')}`);
  console.log(`[create-alias] generated app: ${evidence.generatedApp} (scratch tree removed)`);
  console.log(`[create-alias] packed CLI usage: ${evidence.usageLine}`);
  console.log(`[create-alias] pre-publish create-initializer qualification passed`);
}

// ---------------------------------------------------------------------------
// The release line a published artifact is qualified against (#1717)
// ---------------------------------------------------------------------------
//
// Judge the published starter against its own release tag, not the current
// checkout: later releases may carry a different Vite pin.
