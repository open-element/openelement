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
 *   `dist/index.html`. The parent generated page's claim adopts the SSR tree
 *   and its static-attribute seed rejects the mutated value before adoption
 *   (the probe's client-props parity is the second line of the same drift), so
 *   the mutation must surface as a claim failure on every engine.
 * - `no-client-registration`: neutralize the generated island's ACTIVATION
 *   chunk (read from the page's island manifest), so the generated class is
 *   never defined. The generated lane registers through the activation wrapper
 *   and derives the tag from the class, so a literal `customElements.define()`
 *   regex in `client.js` no longer names the one registration path (the
 *   class-lane bundle spelled it literally). The mutation is structural: the
 *   server-rendered island manifest is the build's own record of the chunk that
 *   owns the tag's activation. With no definition the probe fails closed at the
 *   missing upgrade (and no pre-definition snapshot) instead of silently
 *   accepting a never-upgraded host.
 *
 * The files are restored after each mode; nothing outside the temp app changes.
 */
export async function verifyGeneratedSsrHostNegatives(
  distDir: string,
  corpus: InteropCorpus,
  browsers: readonly BrowserName[],
): Promise<GeneratedSsrHostNegativeEvidence[]> {
  const pagePath = join(distDir, 'index.html');
  // The exact fail-closed identity each mutation must produce. `wrong-props` is
  // caught by the parent generated-page claim's static-attribute seed (the SSR
  // byte no longer matches the declared authored value); `no-client-registration`
  // is caught by the missing in-place upgrade.
  const modes = [
    {
      mode: 'wrong-props' as const,
      expected: 'static attribute title has value "negative-wrong-props"',
    },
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
      // The generated lane registers inside the island's activation chunk and
      // derives the tag from the class, so the mutation targets the chunk the
      // built page's own island manifest names for this tag. The class-lane
      // bundle spelled a literal `customElements.define("…")` in client.js;
      // that literal is no longer the registration shape.
      const pageHtml = await readFile(pagePath, 'utf8');
      const manifestEntry = new RegExp(
        `\\["${escapeRegExp(corpus.generatedSsrHost.tag)}","[a-z]+","([^"]+)"\\]`,
      ).exec(pageHtml);
      const activationPath = manifestEntry?.[1];
      if (activationPath === undefined) {
        throw new Error(
          'no-client-registration: negative setup failed (the island manifest names no ' +
            'activation chunk for the generated SSR host tag)',
        );
      }
      const chunkPath = join(distDir, activationPath.replace(/^\/+/, ''));
      const original = await readFile(chunkPath, 'utf8');
      await writeFile(chunkPath, 'export default () => {};\n');
      restore = () => {
        writeFileSync(chunkPath, original);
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
