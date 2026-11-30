/**
 * The generated-host DSD claim negative controls (ADR-0189 split of
 * qualify.ts): mutate ONLY the built temporary app's artifacts — a wrong SSR
 * `title` attribute and a removed generated client registration — and prove the
 * claim probe fails closed on every requested engine. The artifacts are
 * restored after each mode; nothing outside the temp app changes.
 */
import { writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { escapeRegExp } from '../../../tools/lib/text.ts';
import { verifyBrowser } from './browser-verify.ts';
import type {
  BrowserName,
  GeneratedSsrHostNegativeEvidence,
  InteropCorpus,
} from './corpus-schema.ts';

/**
 * M11 new-host claim NEGATIVE controls (all requested engines).
 *
 * Both mutations target ONLY the built artifacts of the temporary app:
 * - `wrong-props`: rewrite the SSR host's literal `title` attribute in
 *   `dist/index.html`. The client class replays the mutated attribute, so the
 *   client props no longer match the SSR content/attribute facts and the claim
 *   probe must fail closed.
 * - `no-client-registration`: remove the generated client entry's
 *   `customElements.define("interop-generated-ssr-card", …)` call. With the
 *   atomic define-hook capture no pre-definition snapshot is taken, so the
 *   probe fails closed at the missing upgrade instead of silently accepting a
 *   never-upgraded host.
 *
 * The files are restored after each mode; nothing outside the temp app changes.
 */
export async function verifyGeneratedSsrHostNegatives(
  distDir: string,
  corpus: InteropCorpus,
  browsers: readonly BrowserName[],
): Promise<GeneratedSsrHostNegativeEvidence[]> {
  const pagePath = join(distDir, 'index.html');
  const clientEntryPath = join(distDir, 'client', 'islands', 'client.js');
  const modes = [
    { mode: 'wrong-props' as const, expected: 'client props do not match' },
    { mode: 'no-client-registration' as const, expected: 'did not upgrade the SSR host in place' },
  ];
  const results: GeneratedSsrHostNegativeEvidence[] = [];
  for (const { mode, expected } of modes) {
    // Assigned in both branches below; the initial no-op is never read.
    let restore: () => void;
    if (mode === 'wrong-props') {
      const original = await readFile(pagePath, 'utf8');
      const pattern = new RegExp(
        `(<${escapeRegExp(corpus.generatedSsrHost.tag)}(?:[^>]*?)\\stitle=")[^"]*(")`,
      );
      const patched = original.replace(pattern, '$1negative-wrong-props$2');
      if (patched === original) {
        throw new Error(
          `${corpus.generatedSsrHost.tag}: negative setup failed (no SSR title attribute found)`,
        );
      }
      await writeFile(pagePath, patched);
      restore = () => {
        writeFileSync(pagePath, original);
      };
    } else {
      const original = await readFile(clientEntryPath, 'utf8');
      const definePattern =
        /customElements\.define\(`interop-generated-ssr-card`,[A-Za-z0-9_$]+\)/u;
      const patched = original.replace(definePattern, 'void 0');
      if (patched === original) {
        throw new Error(
          'no-client-registration: negative setup failed (no generated client define call found)',
        );
      }
      await writeFile(clientEntryPath, patched);
      restore = () => {
        writeFileSync(clientEntryPath, original);
      };
    }
    try {
      for (const browserName of browsers) {
        try {
          await verifyBrowser(distDir, corpus, browserName);
          results.push({
            browser: browserName,
            mode,
            red: false,
            observedFailure: 'the negative mutation passed (claim assertion did not fail)',
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          results.push({
            browser: browserName,
            mode,
            red: message.includes(expected),
            observedFailure: message.split('\n')[0]!.slice(0, 500),
          });
        }
      }
    } finally {
      restore();
    }
  }
  const notRed = results.filter((result) => !result.red);
  if (notRed.length > 0) {
    throw new Error(
      `new-host claim negative controls did not fail closed: ${JSON.stringify(notRed)}`,
    );
  }
  return results;
}
