/**
 * Seed the git-ignored ledger module routes import during typecheck.
 *
 * `routes/index.tsx` and `routes/zh.tsx` import `../.openElement/site-ledger.ts`.
 * A build creates it through the Vite config, but a clean checkout has no
 * `.openElement` directory yet, so `typecheck` runs this first. Existing
 * measured ledgers are preserved (`wx`); only a missing file is seeded with
 * the empty metrics module.
 */
import { mkdirSync } from 'node:fs';
import { open, unlink, type FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../tools/lib/is-main-module.ts';
import { EMPTY_SITE_METRICS, INTEROP_CODE } from './site-metrics-format.ts';
import { ledgerModuleSource } from './site-metrics.ts';
import { highlightSiteCode, readHeroSource } from './site-highlight.ts';

const ledgerPath = fileURLToPath(new URL('./.openElement/site-ledger.ts', import.meta.url));

export async function ensureLedger(): Promise<void> {
  mkdirSync(dirname(ledgerPath), { recursive: true });
  let handle: FileHandle;
  try {
    handle = await open(ledgerPath, 'wx');
  } catch (error) {
    // Another process seeded it first; that ledger stays authoritative.
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    throw error;
  }
  try {
    const highlights = await highlightSiteCode({
      hero: EMPTY_SITE_METRICS.hero,
      heroSource: await readHeroSource(),
      interopCode: INTEROP_CODE,
    });
    await handle.writeFile(ledgerModuleSource({ ...EMPTY_SITE_METRICS, highlights }));
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(ledgerPath).catch(() => {});
    throw error;
  }
}

if (isMainModule(import.meta)) await ensureLedger();
