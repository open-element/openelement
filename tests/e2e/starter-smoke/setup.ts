#!/usr/bin/env node
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runCommand } from '../../../tools/lib/node-command.ts';
import { assertPackedDryRun } from '../../../tools/release/publish-npm-candidate.ts';
import { scaffoldPackedStarter } from '../../../tools/release/consumer-packaged-starter-setup.ts';
import { createStarterSmokeWorkDir, starterSmokeAppDir } from './paths.ts';

const digest = process.env.OPENELEMENT_PACKED_DRY_RUN_DIGEST;
if (digest !== undefined)
  await assertPackedDryRun(resolve(import.meta.dirname, '../../..'), digest);
const workDir = createStarterSmokeWorkDir();
const appDir = starterSmokeAppDir(workDir);
const depsDir = join(workDir, 'deps');
// The caller may own workDir. Only retire our previous scaffold and extraction.
for (const path of [appDir, depsDir]) await rm(path, { recursive: true, force: true });
await scaffoldPackedStarter(appDir, depsDir, digest !== undefined);

const options = { stdin: 'null', cwd: appDir } as const;
await runCommand('pnpm', ['install', '--no-frozen-lockfile'], options);
for (const task of ['typecheck', 'lint', 'test', 'build']) {
  await runCommand('pnpm', ['run', task], options);
}
