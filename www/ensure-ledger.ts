/**
 * Seed the git-ignored ledger module routes import during typecheck.
 *
 * `routes/index.tsx` and `routes/zh.tsx` import `../.openElement/site-ledger.ts`.
 * A build creates it through the Vite config, but a clean checkout has no
 * `.openElement` directory yet, so `typecheck` runs this first. Existing
 * measured ledgers are preserved (`wx`); only a missing file is seeded with
 * the empty metrics module.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { link, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../tools/lib/is-main-module.ts';
import { EMPTY_SITE_METRICS, INTEROP_CODE } from './site-metrics-format.ts';
import { ledgerModuleSource } from './site-metrics.ts';
import { highlightSiteCode, readHeroSource } from './site-highlight.ts';

const ledgerPath = fileURLToPath(new URL('./.openElement/site-ledger.ts', import.meta.url));

export async function ensureLedger(): Promise<void> {
  mkdirSync(dirname(ledgerPath), { recursive: true });
  const tmpPath = `${ledgerPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const highlights = await highlightSiteCode({
      hero: EMPTY_SITE_METRICS.hero,
      heroSource: await readHeroSource(),
      interopCode: INTEROP_CODE,
    });
    const module = ledgerModuleSource({ ...EMPTY_SITE_METRICS, highlights });
    await writeFile(tmpPath, module);
    try {
      await link(tmpPath, ledgerPath);
    } catch (error) {
      // Another process seeded it first; that ledger stays authoritative.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  } finally {
    await unlink(tmpPath).catch(() => {});
  }
}

if (isMainModule(import.meta)) await ensureLedger();
