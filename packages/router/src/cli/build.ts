#!/usr/bin/env node
import { nodeFloorProblem } from './node-version.ts';

const problem = nodeFloorProblem(process.versions.node);
if (problem) {
  process.stderr.write(`${problem}\n`);
  process.exit(1);
}
const { runCli } = await import('./commands.ts');
const code = await runCli(['build', ...process.argv.slice(2)]);
if (code !== 0) process.exitCode = code;
