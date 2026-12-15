#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

const [command, ...args] = process.argv.slice(2);
if (args.length || !['build', 'manual'].includes(command)) {
  console.log('Usage: oros build | oros manual');
  if (command !== '--help') process.exitCode = 1;
} else if (command === 'manual') {
  const { metadata } = await import('./core.mjs');
  const { writeManual } = await import('./manual.mjs');
  const manifest = JSON.parse(await readFile('package.json', 'utf8'));
  const index = await writeManual(await metadata(['docs/**/*.md']), manifest, 'dist');
  console.log('dist/agent-docs.json', index.tasks.length, 'sections');
} else {
  const { buildSite } = await import('./generator.mjs');
  for (const page of await buildSite()) console.log(page.href);
}
