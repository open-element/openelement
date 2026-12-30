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

export const SITE_SCRIPT_NAMES = ['preference', 'search'] as const;
export type SiteScriptName = (typeof SITE_SCRIPT_NAMES)[number];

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

/** Build the two content-hashed script assets from `www/scripts/`. */
export function buildSiteScripts(sourceDir = SCRIPT_SOURCE_DIR): SiteScriptAsset[] {
  return SITE_SCRIPT_NAMES.map((name) => {
    const source = readFileSync(join(sourceDir, `${name}.js`), 'utf8');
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
  });
}

/** The exact script tags used by the static 404 document. */
export function siteScriptTags(assets: readonly SiteScriptAsset[]): string {
  return assets
    .map((asset) =>
      asset.name === 'preference'
        ? `<script src="${asset.url}"></script>`
        : `<script defer src="${asset.url}"></script>`,
    )
    .join('\n    ');
}
