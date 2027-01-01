#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { runCli } from './commands.ts';

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const code = await runCli(process.argv.slice(2));
  if (code !== 0) process.exitCode = code;
}
