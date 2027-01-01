#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { nodeFloorProblem } from './node-version.ts';

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const problem = nodeFloorProblem(process.versions.node);
  if (problem) {
    process.stderr.write(`${problem}\n`);
    return 1;
  }
  const { runCli } = await import('./commands.ts');
  return runCli(argv);
}

if (isMainModule()) {
  const code = await main(process.argv.slice(2));
  if (code !== 0) process.exitCode = code;
}
