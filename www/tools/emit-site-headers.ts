/**
 * Emit the Site's Cloudflare Pages `_headers` from the verified publish
 * manifest (S5-02).
 *
 * Build-artifact emitter, not a generator: the output lands in `www/dist`
 * (Git-ignored, rebuilt on every `site:build`), so there is no committed mirror
 * and no `--check` task. `emit:headers` runs inside `www#build` after the
 * Router build (which stages the INCOMPLETE publish record: `--publish-partial`,
 * because this pipeline keeps producing public files) and before `emit:sitemap`,
 * the final seal that copies `_headers` into `dist-public` and stamps the
 * record complete. Reading the staged subset is legal only here, inside the
 * owning pipeline (`allowIncomplete`); every external consumer takes the strict
 * form and refuses the intermediate record.
 *
 * The policy is not restated here: `www/tools/lib/site-cache-headers.ts` reads
 * the manifest record and `packages/router/src/vite/internal/static-cache.ts`
 * owns the directives. Missing/unreadable behavior: the emitter refuses to
 * write when the publish manifest cannot be verified — a failed build never
 * ships an edge header file guessed from a stale snapshot.
 */
import { rename, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPublishOutput } from '../../packages/router/src/vite/internal/publish-manifest.ts';
import {
  HEADERS_RULE_LIMIT,
  cacheHeaderRules,
  renderCacheHeaders,
} from './lib/site-cache-headers.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(repoRoot, 'www/dist');
const outFile = join(dist, '_headers');

const { files } = checkPublishOutput(dist, { allowIncomplete: true });
const text = renderCacheHeaders(files);
const ruleCount = cacheHeaderRules(files).length;

// Idempotent and atomic, like the other Site emitters: a build that runs twice
// over the same output directory must rewrite the same file rather than fail
// on its own previous output.
const tempFile = `${outFile}.${process.pid}.tmp`;
await writeFile(tempFile, text, 'utf8');
await rename(tempFile, outFile);
console.log(`site cache headers written: ${ruleCount}/${HEADERS_RULE_LIMIT} rules (${outFile}).`);
