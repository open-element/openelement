import { readFileSync } from 'node:fs';
import type { BrowserEntryGraphArtifact } from '../../../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';

export function browserGraph(): BrowserEntryGraphArtifact {
  const path = new URL('../dist/client/.vite/oe-browser-entry-graph.json', import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function islandPattern(tag: string): string {
  const island = browserGraph().islands.find((row) => row.tag === tag);
  if (!island) throw new Error('Missing client island ' + tag);
  return '**/client/' + island.chunkFile;
}
