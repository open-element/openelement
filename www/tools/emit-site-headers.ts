/** Write the edge policy atomically inside the final Router producer. */
import { renameSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { join } from 'node:path';
import {
  type CachePolicyFiles,
  HEADERS_RULE_LIMIT,
  cacheHeaderRules,
  renderCacheHeaders,
} from './lib/site-cache-headers.ts';

export function emitSiteHeaders(dist: string, files: CachePolicyFiles) {
  const outFile = join(dist, '_headers');
  const text = renderCacheHeaders(files);
  const ruleCount = cacheHeaderRules(files).length;

  const tempFile = `${outFile}.${process.pid}.tmp`;
  writeFileSync(tempFile, text, 'utf8');
  renameSync(tempFile, outFile);
  console.log(`site cache headers written: ${ruleCount}/${HEADERS_RULE_LIMIT} rules (${outFile}).`);
}
