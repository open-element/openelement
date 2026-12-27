/**
 * Seed the git-ignored ledger module routes import during typecheck.
 *
 * `routes/index.tsx` and `routes/zh.tsx` import `../.openElement/beta3-ledger.ts`.
 * A build creates it through the Vite config, but a clean checkout has no
 * `.openElement` directory yet, so `typecheck` runs this first. Existing
 * measured ledgers are preserved (`wx`); only a missing file is seeded with
 * the empty metrics module.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../tools/lib/is-main-module.ts';
import { EMPTY_SITE_METRICS } from './site-metrics-format.ts';
import { ledgerModuleSource } from './site-metrics.ts';

const ledgerPath = fileURLToPath(new URL('./.openElement/beta3-ledger.ts', import.meta.url));

export function ensureLedger(): void {
  mkdirSync(dirname(ledgerPath), { recursive: true });
  try {
    writeFileSync(ledgerPath, ledgerModuleSource(EMPTY_SITE_METRICS), { flag: 'wx' });
  } catch (error) {
    // Another process seeded it first; that ledger stays authoritative.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

if (isMainModule(import.meta)) ensureLedger();
