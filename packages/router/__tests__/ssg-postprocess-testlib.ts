/**
 * Shared fixtures for the ssg-postprocess suites.
 *
 * Split out of `ssg-postprocess.test.ts` (Alpha18 wave 3b): the temp-dir and
 * manifest/context builders live here once; the suites own the assertions.
 * Extracted verbatim.
 */

import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { vi } from 'vitest';
import { cleanSsrArtifacts } from '../src/vite/internal/ssg/build-postprocess.ts';
import { stableHash } from '../src/vite/internal/ssg/ssg-helpers.ts';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import { join } from 'node:path';

export function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'open-test-'));
}

export async function pageManifestPath(outputDir: string, route: string): Promise<string> {
  // sha256 hex of the route, matching island-manifest.ts's stableHash naming.
  return join(outputDir, 'island-manifests', `page-${await stableHash(route)}.json`);
}

export function cleanup(dir: string) {
  try {
    rmSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
}

export const PROJECTION_RUNTIME_PRELOADS = new Map([
  ['/client/islands/island-counter-Ab12.js', ['/client/islands/element-runtime-Bh4sh.js']],
]);

export function ctxView(manifest: ClientAssetManifest | null, root: string) {
  return {
    phase3: { root, outDir: 'dist', base: '/', upgradeStrategy: 'idle' as const },
    phase1: {
      islandTagNames: ['open-counter'],
      islandFiles: ['counter.ts'],
      packageIslandDecls: [],
      compilerBehaviorDecls: [],
      islandMeta: {},
    },
    clientAssetManifest: manifest,
  };
}

export function dirExists(path: string): boolean {
  try {
    return statSync(path).isDirectory;
  } catch {
    return false;
  }
}

export function writeProjectionPages(dist: string): void {
  mkdirSync(join(dist, 'guide'), { recursive: true });
  writeFileSync(
    join(dist, 'index.html'),
    '<html><head></head><body><open-counter></open-counter></body></html>',
  );
  writeFileSync(
    join(dist, 'guide', 'page.html'),
    '<html><head></head><body><p>no islands here</p></body></html>',
  );
}

export const PROJECTION_MANIFEST: ClientAssetManifest = {
  entry: '/client/islands/client.js',
  islands: {
    'open-counter': { file: '/client/islands/island-counter-Ab12.js', strategy: 'idle' },
  },
  shared: ['/client/islands/element-runtime-Bh4sh.js'],
  styles: [],
};

export async function captureWarn(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'warn').mockImplementation((message: unknown) => {
    lines.push(String(message));
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return lines;
}

export function postprocessCtx(root: string) {
  return { phase3: { root, outDir: 'dist' } } as unknown as Parameters<typeof cleanSsrArtifacts>[0];
}
