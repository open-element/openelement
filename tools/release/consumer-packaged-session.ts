/**
 * consumer-packaged-session.ts — the dev-feedback and start-server sessions of
 * the packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * The dev session is the adopter's public development command: live SSR routes
 * and forms, browser continuation, page/route edit feedback, a broken edit
 * surfacing as 500, port release and restart. The start session runs every
 * over-the-wire probe against cli/start.
 */

import { formatError } from '@openelement/element';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { editConsumerSource, pollDevPage, withServer } from './consumer-packaged-server.ts';
import { type PackedAppOutcome, attempt } from './consumer-packaged-cells.ts';
import {
  postInvalid,
  postValid,
  runBrowserContinuationProbe,
  runDevWarmupProbe,
  runGetProbes,
  type PackedAppLegSpec,
} from './consumer-packaged-browser-phases.ts';

// ─── Dev server session ─────────────────────────────────────────────────────
//
// The packed consumer's public development command is the same one the create
// template exposes: the package.json `dev` script (vite dev over the packed
// router plugin), run through npm using the installed app.
// Development feedback is SSR re-render on the next request plus a
// full page reload — no component-level HMR is promised or asserted. The
// session proves:
//   1. the dev server boots and serves the same routes/forms as the build
//      (live SSR: /, /notes, detail, both 404 channels, form 422/303+PRG);
//   2. the browser continuation contract holds in dev (island activates
//      without a full reload);
//   3. a page-component edit AND a route-module edit reach the served
//      document (old marker gone, new marker present — a change that never
//      lands is a FAIL, not a PASS);
//   4. a broken edit surfaces as a 500 — never as stale success — and the
//      server recovers after the revert;
//   5. stop frees the port and a fresh boot on a new port serves again.
// Form probes run before the feedback edits: the edits invalidate the dev SSR
// module graph, which re-executes app/store.ts and resets the in-memory note
// store — expected dev semantics, asserted nowhere after the edits.

export async function devSession(spec: PackedAppLegSpec, tmp: string): Promise<string> {
  const leg = spec.renderer;
  const label = `packed-app-${leg} dev server`;
  const devArgs = (port: number): string[] => [
    'dev',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ];
  await withServer(
    label,
    'dev',
    devArgs,
    tmp,
    async (baseUrl) => {
      // 1. Live SSR over the wire: same probe set the production modes answer.
      await runGetProbes(spec, baseUrl);
      await postInvalid(baseUrl);
      await postValid(spec, baseUrl);

      // 2. Browser continuation in dev (compiled kernel claim). Warm up
      //    first: vite's cold-cache dep optimization forces one full reload,
      //    which must not be attributed to the island lifecycle.
      await runDevWarmupProbe(tmp, baseUrl, leg);
      await runBrowserContinuationProbe(tmp, baseUrl, leg, 'dev-continuation');

      // 3. Dev feedback: a component edit and a route-module edit must both
      //    reach the served document; the previous content must be gone.
      //    Whatever happens, both files are restored byte-identically so the
      //    later build/start cells never read a mutated tree.
      const edits = spec.devEdits;
      const componentOriginal = readFileSync(join(tmp, edits.componentFile), 'utf8');
      const routeOriginal = readFileSync(join(tmp, edits.routeFile), 'utf8');
      try {
        editConsumerSource(tmp, edits.componentFile, edits.componentFrom, edits.componentTo);
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { present: [edits.componentTo], absent: [edits.componentFrom] },
          'dev feedback: component edit',
        );
        editConsumerSource(tmp, edits.routeFile, edits.routeFrom, edits.routeTo);
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { present: [edits.routeTo], absent: [edits.routeFrom] },
          'dev feedback: route module edit',
        );

        // 4. A broken edit must surface as a server error — never disguised as
        //    success or as stale last-good content.
        writeFileSync(
          join(tmp, edits.componentFile),
          `${componentOriginal}\nexport const __devBroken = ;\n`,
        );
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { status: 500, absent: [edits.componentTo] },
          'dev error visibility: broken component edit',
        );
        writeFileSync(join(tmp, edits.componentFile), componentOriginal);
        await pollDevPage(
          baseUrl,
          edits.probePath,
          { present: [edits.componentFrom] },
          'dev recovery after revert',
        );
      } finally {
        writeFileSync(join(tmp, edits.componentFile), componentOriginal);
        writeFileSync(join(tmp, edits.routeFile), routeOriginal);
      }
    },
    'npm',
  );

  // 5. Stop lifecycle: the port must be freed, and a fresh boot must serve.
  await withServer(
    `${label} (restart)`,
    'dev',
    devArgs,
    tmp,
    async (baseUrl) => {
      await pollDevPage(baseUrl, '/', { present: [spec.probes[0].markers[0]] }, 'dev restart');
    },
    'npm',
  );

  return 'dev server: routes/forms/404 live, continuation ok, component+route edits reflected, broken edit = 500 (no stale success), stop frees port, restart serves';
}

// ─── Server sessions ────────────────────────────────────────────────────────

export interface SessionOutcome {
  gets: PackedAppOutcome;
  form422: PackedAppOutcome;
  form303: PackedAppOutcome;
  browser: PackedAppOutcome;
}

/**
 * Boot cli/start once for HTTP, forms and browser continuation. Each phase
 * keeps its own verdict. A server startup or teardown failure fails start.
 */
export async function serveSession(spec: PackedAppLegSpec, tmp: string): Promise<SessionOutcome> {
  const label = `packed-app-${spec.renderer} start server`;
  const argsFor = () => [];
  const pending = (phase: string): PackedAppOutcome => ({
    ok: false,
    detail: `${phase} not reached`,
  });
  const result: SessionOutcome = {
    gets: pending('GET probes'),
    form422: pending('form-422'),
    form303: pending('form-303'),
    browser: pending('browser-continuation'),
  };
  try {
    await withServer(
      label,
      'start',
      argsFor,
      tmp,
      async (baseUrl) => {
        result.gets = await attempt(() => runGetProbes(spec, baseUrl));
        result.form422 = await attempt(() => postInvalid(baseUrl));
        result.form303 = await attempt(() => postValid(spec, baseUrl));
        result.browser = await attempt(() =>
          runBrowserContinuationProbe(tmp, baseUrl, spec.renderer),
        );
      },
      'npm',
    );
  } catch (error) {
    const detail = formatError(error);
    result.gets = { ok: false, detail };
    for (const phase of ['form422', 'form303', 'browser'] as const) {
      if (result[phase].detail.endsWith('not reached')) result[phase] = { ok: false, detail };
    }
  }
  return result;
}

export function requireStartOutcome(label: string, outcome: PackedAppOutcome | undefined): string {
  if (!outcome) throw new Error(`${label} failed: start: not run`);
  if (!outcome.ok) throw new Error(`${label} failed: start: FAIL (${outcome.detail})`);
  return `start: ok (${outcome.detail})`;
}
