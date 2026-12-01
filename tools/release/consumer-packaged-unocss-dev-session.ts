/**
 * consumer-packaged-unocss-dev-session.ts — the real dev consumption leg of the
 * packed-artifact UnoCSS consumer walkthrough
 * (tools/release/consumer-packaged-unocss.ts).
 *
 * The packed router plugin under `vite`, qualified over the wire and in one
 * browser: live SSR, both stylesheet channels, a config edit moving rules
 * without a restart, a broken configuration keeping the server alive, a broken
 * source edit surfacing as 500, and the packed island upgrading.
 */

import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reservePort, runConsumer } from './consumer-packaged-shared.ts';
import { BROWSER_TIMEOUT_MS, DEV_BOOT_TIMEOUT_MS } from './consumer-packaged-unocss-constants.ts';
import {
  documentSheetUrl,
  componentSheetUrl,
  fetchPage,
  pollPage,
} from './consumer-packaged-unocss-assertions.ts';

/**
 * The real dev consumption leg: the packed router plugin under `vite` — the
 * same dev face the starter template ships — qualified over the wire and in
 * one browser:
 *
 *   1. live SSR of the whole tree (shadow layout and its nested light page
 *      included) with the DSD templates rendered;
 *   2. BOTH stylesheet channels observable: the head-linked versioned document
 *      sheet (tokens + light utilities + the application's reset) and the
 *      DSD-declared component sheet (shadow utilities, no reset);
 *   3. a `uno.config.ts` edit moves the compiled rules without a restart (the
 *      document sheet re-points at a new versioned URL, the component sheet
 *      recompiles at its stable dev URL);
 *   4. a BROKEN configuration must not take the server down (the served sheets
 *      keep the previously loaded configuration — the engine's documented
 *      behavior), and restoring the configuration recovers without a restart;
 *   5. a broken source edit surfaces as a 500 — never stale success — and the
 *      server recovers after the revert;
 *   6. the packed island UPGRADES on the dev page (chromium — the upgrade fact
 *      HTTP cannot see; the three-engine matrix stays a property of the built
 *      output and runs against `oe start`).
 *
 * Every mutated file is restored byte-identically in the `finally`, before any
 * build-derived cell could read the tree.
 */
export async function devConsumptionSession(app: string): Promise<string> {
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const dev = spawn(
    'pnpm',
    ['run', 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: app,
      env: { ...process.env, OPEN_ELEMENT_PORT: String(port), OPEN_ELEMENT_HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group: the stop below must reach pnpm's node/sh
      // grandchildren (the vite server) too, or they keep the stdio pipes open
      // and this process never exits (same teardown contract as `oe start`).
      detached: true,
    },
  );
  let exited = false;
  dev.addListener('exit', () => {
    exited = true;
  });
  const chunks: Uint8Array[] = [];
  void (async () => {
    for await (const chunk of dev.stdout!) chunks.push(chunk as Uint8Array);
  })();
  void (async () => {
    for await (const chunk of dev.stderr!) chunks.push(chunk as Uint8Array);
  })();
  const devOutput = () =>
    new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));

  const configPath = join(app, 'uno.config.ts');
  const labPath = join(app, 'app', 'islands', 'packed-lab.tsx');
  const configOriginal = await readFile(configPath, 'utf8');
  const labOriginal = await readFile(labPath, 'utf8');
  try {
    // 1. Live SSR: the whole tree renders, DSD templates included.
    const ssrMarkers = ['packed-lab', 'probe-card', 'probe-shadow-layout', 'probe-nested-page'];
    const ssr = await pollPage(
      baseUrl,
      '/',
      'dev SSR',
      (page) =>
        page.status === 200 &&
        page.text.includes('<template shadowrootmode="open"') &&
        ssrMarkers.every((marker) => page.text.includes(marker)),
      (page) =>
        `status=${page.status}, missing=[${ssrMarkers
          .filter((marker) => !page.text.includes(marker))
          .join(', ')}], dsd=${page.text.includes('<template shadowrootmode="open"')}`,
      DEV_BOOT_TIMEOUT_MS,
    );

    // 2. Both stylesheet channels, observable over the wire.
    const docHref = documentSheetUrl(ssr.text);
    if (docHref === undefined) {
      throw new Error(`the dev head links no document sheet:\n${ssr.text.slice(0, 1200)}`);
    }
    const docCss = await fetchPage(baseUrl, docHref);
    if (docCss.status !== 200) {
      throw new Error(`the dev document sheet answered ${docCss.status}`);
    }
    if (!docCss.text.includes('--probe-paper')) {
      throw new Error(
        'the dev document sheet carries no token source (the declared theme did not compile)',
      );
    }
    if (!/\.p-6\s*\{/.test(docCss.text)) {
      throw new Error('the dev document sheet carries no compiled light utility');
    }
    // The application DECLARES the engine, so the dev document owns the reset.
    if (!docCss.text.includes('box-sizing: border-box')) {
      throw new Error(
        'the dev document sheet carries no reset (the application declared the entry)',
      );
    }
    const cardDsdStart = ssr.text.indexOf('<probe-card');
    const cardDsdEnd = ssr.text.indexOf('</probe-card>');
    if (cardDsdStart === -1 || cardDsdEnd === -1) {
      throw new Error('the dev SSR rendered no probe-card DSD');
    }
    const compHref = componentSheetUrl(ssr.text.slice(cardDsdStart, cardDsdEnd));
    if (compHref === undefined) {
      throw new Error('the dev DSD declares no component sheet link');
    }
    const compBefore = await fetchPage(baseUrl, compHref);
    if (compBefore.status !== 200) {
      throw new Error(`the dev component sheet answered ${compBefore.status}`);
    }
    if (!/\.p-4\s*\{/.test(compBefore.text)) {
      throw new Error('the dev component sheet carries no compiled shadow utility');
    }
    if (compBefore.text.includes('box-sizing: border-box')) {
      throw new Error('the dev component sheet carries a reset (it must not)');
    }

    // 3. An uno.config.ts edit must move the compiled rules without a restart.
    const versionBefore = documentSheetUrl((await fetchPage(baseUrl, '/')).text);
    if (versionBefore === undefined) throw new Error('the dev head lost its document sheet link');
    if (!/\.probe-card\s*\{[^}]*var\(--spacing\)\s*\*\s*3/.test(compBefore.text)) {
      throw new Error('the component sheet did not carry the pre-edit shortcut rule (p-3)');
    }
    const configEdited = configOriginal.replace("'rounded-lg p-3'", "'rounded-lg p-6'");
    if (configEdited === configOriginal) {
      throw new Error('dev feedback edit: uno.config.ts does not contain the expected shortcut');
    }
    await writeFile(configPath, configEdited, 'utf8');
    // The generated path's documented dev contract: the rebuilt generator
    // re-points the head link at a NEW versioned URL, and the component sheet
    // recompiles per request at its stable dev URL.
    await pollPage(
      baseUrl,
      '/',
      'dev feedback: the uno.config.ts edit re-points the document sheet',
      (page) => {
        const href = documentSheetUrl(page.text);
        return page.status === 200 && href !== undefined && href !== versionBefore;
      },
      (page) => `status=${page.status}, document sheet=${documentSheetUrl(page.text) ?? 'none'}`,
    );
    const compEdited = await fetchPage(baseUrl, compHref);
    if (compEdited.status !== 200) {
      throw new Error(`the edited component sheet answered ${compEdited.status}`);
    }
    if (!/\.probe-card\s*\{[^}]*var\(--spacing\)\s*\*\s*6/.test(compEdited.text)) {
      throw new Error('the edited shortcut (p-6) never reached the served component sheet');
    }
    if (/\.probe-card\s*\{[^}]*var\(--spacing\)\s*\*\s*3/.test(compEdited.text)) {
      throw new Error('the served component sheet still carries the pre-edit shortcut rule (p-3)');
    }

    // 5. A broken configuration must not take the dev server down, and the fix
    //    must recover without a restart.
    const versionEdited = documentSheetUrl((await fetchPage(baseUrl, '/')).text);
    if (versionEdited === undefined) throw new Error('the dev head lost its document sheet link');
    await writeFile(configPath, 'export default { presets: [presetWind4(] });\n', 'utf8');
    for (let tick = 0; tick < 8; tick += 1) {
      const page = await fetchPage(baseUrl, '/');
      if (page.status !== 200) {
        throw new Error(
          `the dev server answered ${page.status} while the configuration was broken — ` +
            'it must keep serving (the engine keeps the previously loaded configuration), never die',
        );
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 1000));
    }
    await writeFile(configPath, configOriginal, 'utf8');
    await pollPage(
      baseUrl,
      '/',
      'dev recovery: the restored uno.config.ts re-points the document sheet',
      (page) => {
        const href = documentSheetUrl(page.text);
        return page.status === 200 && href !== undefined && href !== versionEdited;
      },
      (page) => `status=${page.status}, document sheet=${documentSheetUrl(page.text) ?? 'none'}`,
    );
    const compRecovered = await fetchPage(baseUrl, compHref);
    if (!/\.probe-card\s*\{[^}]*var\(--spacing\)\s*\*\s*3/.test(compRecovered.text)) {
      throw new Error(
        'the restored configuration did not recover the original shortcut rule (p-3)',
      );
    }

    // 6. A broken source edit surfaces as a 500 — never stale success — and
    //    the server recovers after the revert.
    await writeFile(labPath, `${labOriginal}\nexport const __devBroken = ;\n`, 'utf8');
    await pollPage(
      baseUrl,
      '/',
      'dev error visibility: the broken component edit',
      (page) => page.status === 500,
      (page) => `status=${page.status} (a stale 200 would hide the break)`,
    );
    await writeFile(labPath, labOriginal, 'utf8');
    await pollPage(
      baseUrl,
      '/',
      'dev recovery after the source revert',
      (page) => page.status === 200 && page.text.includes('packed-lab'),
      (page) => `status=${page.status}`,
    );

    // 6. The packed island UPGRADES on the dev page — the one dev fact HTTP
    //     cannot see, so it runs last, after every wire-level fact above.
    const upgrade = await runConsumer('node', ['pw-dev-probe.mjs', baseUrl], app, {
      timeoutMs: BROWSER_TIMEOUT_MS,
    });
    if (!upgrade.success || !upgrade.output.includes('DEV-UPGRADE-OK chromium')) {
      throw new Error(`the dev upgrade probe failed:\n${upgrade.output.slice(0, 4000)}`);
    }

    return (
      'dev: SSR + island upgrade green, both sheet channels observable, the uno.config edit ' +
      'moved the rules, a broken configuration kept serving and recovered, a broken source edit ' +
      'answered 500 and recovered after the revert'
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`the dev consumption session failed: ${detail}\n${devOutput().slice(-4000)}`, {
      cause: error,
    });
  } finally {
    await writeFile(configPath, configOriginal, 'utf8');
    await writeFile(labPath, labOriginal, 'utf8');
    if (!exited) {
      try {
        process.kill(-dev.pid!, 'SIGTERM');
      } catch {
        dev.kill('SIGTERM');
      }
    }
    await new Promise((resolveStop) => setTimeout(resolveStop, 500));
  }
}
