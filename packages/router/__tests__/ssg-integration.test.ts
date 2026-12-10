/**
 * @openelement/router - SSG integration tests
 *
 * Tests the SSG post-processing pipeline under the #1471/S4b contract:
 *   1. islandChunkMapFromAssetManifest - client asset manifest -> tagName -> chunk URL
 *      (identity-driven; no output file name is ever parsed)
 *   2. injectCspMeta - add CSP meta tags to HTML
 *
 * The client script is NOT injected post-build: the document renderer embeds
 * the final script tags at render time from the asset manifest.
 *
 * openElement Architecture constraints verified:
 *   - S (Static): DSD content visible without JS
 *   - K+I (Knowledge + Isolated): Islands are the only JS
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { describe, expect, onTestFinished, test } from 'vitest';
import { join } from 'node:path';
import { injectCspMeta, islandChunkMapFromAssetManifest } from '../src/vite/internal/ssg/index.ts';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';

const HOME = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>openElement</title>
</head>
<body>
<docs-home><template shadowroot="open" shadowrootmode="open"><style>:host { display: block; }</style>
  <app-layout currentpath="/"><template shadowroot="open" shadowrootmode="open"><style>:host { display: block; }</style>
    <nav class="docs-sidebar">
      <a href="/" class="" aria-current="">Home</a>
      <a href="/about" class="" aria-current="">About</a>
    </nav>
  </template></app-layout>
</template></docs-home>
</body>
</html>`;

const MANIFEST: ClientAssetManifest = {
  entry: '/client/islands/client.js',
  islands: {
    'my-counter': { file: '/client/islands/island-my-counter-abc123.js', strategy: 'idle' },
    'theme-toggle': { file: '/client/islands/island-theme-toggle-def456.js', strategy: 'load' },
  },
  shared: [],
  styles: [],
};

// ─── Tests ─────────────────────────────────────────────────────

describe('SSG integration', () => {
  test('islandChunkMapFromAssetManifest - maps every scanned island identity', () => {
    const chunkMap = islandChunkMapFromAssetManifest(MANIFEST, ['my-counter', 'theme-toggle']);
    expect(chunkMap).toEqual({
      'my-counter': '/client/islands/island-my-counter-abc123.js',
      'theme-toggle': '/client/islands/island-theme-toggle-def456.js',
    });
  });

  test('islandChunkMapFromAssetManifest - a chunk rename never moves the tag identity', () => {
    const renamed: ClientAssetManifest = {
      ...MANIFEST,
      islands: {
        'my-counter': { file: '/client/islands/shared-bundle-Qq11.js', strategy: 'idle' },
      },
    };
    expect(islandChunkMapFromAssetManifest(renamed, ['my-counter'])).toEqual({
      'my-counter': '/client/islands/shared-bundle-Qq11.js',
    });
  });

  test('CSP injection preserves static DSD content without adding scripts', async () => {
    const dist = await mkdtemp(join(tmpdir(), 'oe-ssg-csp-'));
    onTestFinished(() => rm(dist, { recursive: true, force: true }));
    const page = join(dist, 'index.html');
    await writeFile(page, HOME);
    injectCspMeta(dist, "default-src 'self'; script-src 'self'", false);

    const html = await readFile(page, 'utf8');
    expect(html).toContain('<meta http-equiv="Content-Security-Policy"');
    expect(html).toContain("default-src 'self'");
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('</head>'));
    expect(html).not.toContain('<script');
    expect(html.slice(html.indexOf('<body>'))).toBe(HOME.slice(HOME.indexOf('<body>')));
  });
});
