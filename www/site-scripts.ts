/**
 * Minified, content-hashed site scripts shared by the Vite config, the build
 * driver and the tests.
 *
 * Authoring sources live in `www/scripts/` (never in `public/`, so raw sources
 * with comments are never copied into the deployment tree). Each build emits
 * `/assets/<name>.<content-hash>.js`, which is immutable-cached via `_headers`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minifySync } from 'vite';

export const SITE_SCRIPT_NAMES = ['preference', 'controls', 'search'] as const;
export type SiteScriptName = (typeof SITE_SCRIPT_NAMES)[number] | 'search-dialog';

export interface SiteScriptAsset {
  readonly name: SiteScriptName;
  /** Output path relative to the web root, e.g. `assets/preference.<hash>.js`. */
  readonly file: string;
  /** Root-relative URL used in `<script src>`. */
  readonly url: string;
  readonly hash: string;
  readonly code: string;
  readonly sourceBytes: number;
  readonly bytes: number;
}

const SCRIPT_SOURCE_DIR = fileURLToPath(new URL('./scripts/', import.meta.url));

function buildAsset(name: SiteScriptName, source: string): SiteScriptAsset {
  const result = minifySync(`${name}.js`, source);
  if (result.errors.length > 0) {
    throw new Error(
      `site-scripts: failed to minify ${name}.js: ${result.errors
        .map((error) => error.message)
        .join('; ')}`,
    );
  }
  const code = result.code.trim();
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 10);
  const file = `assets/${name}.${hash}.js`;
  return {
    name,
    file,
    url: '/' + file,
    hash,
    code,
    sourceBytes: Buffer.byteLength(source),
    bytes: Buffer.byteLength(code),
  };
}

/**
 * Build the content-hashed script assets from `www/scripts/`. The dialog module
 * is built first so the eager search trigger can lazy-import its exact hashed
 * URL; only the trigger/preference/controls are referenced by head tags.
 */
export function buildSiteScripts(sourceDir = SCRIPT_SOURCE_DIR): SiteScriptAsset[] {
  const dialog = buildAsset(
    'search-dialog',
    readFileSync(join(sourceDir, 'search-dialog.js'), 'utf8'),
  );
  const scripts = SITE_SCRIPT_NAMES.map((name) => {
    let source = readFileSync(join(sourceDir, `${name}.js`), 'utf8');
    if (name === 'search') {
      source = source.replaceAll('__OE_SEARCH_DIALOG_URL__', dialog.url);
    }
    return buildAsset(name, source);
  });
  return [...scripts, dialog];
}
