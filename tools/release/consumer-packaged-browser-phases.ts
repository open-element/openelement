/**
 * consumer-packaged-browser-phases.ts — the leg specification, HTTP/form
 * probes, browser-continuation classification and dev-warmup phase of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 */

import { join } from 'node:path';
import {
  BROWSER_TIMEOUT_MS,
  runProcess,
  type ProcessRunResult,
} from './consumer-packaged-process.ts';
import { type PackedAppRenderer } from './consumer-packaged-cells.ts';
import { assertIncludes } from './consumer-packaged-server.ts';
import { PACKED_BROWSERS } from './consumer-packaged-probes.ts';

// ─── Leg specification ──────────────────────────────────────────────────────

export interface PackedAppProbe {
  path: string;
  status: number;
  markers: string[];
  absentMarkers?: string[];
}

export interface PackedAppLegSpec {
  renderer: PackedAppRenderer;
  /** npm externals pinned in the consumer package.json beyond vite/hono. */
  externals: Record<string, string>;
  /**
   * Consumer tsconfig.json compilerOptions merged over the node-face base
   * (the jsx settings the packed app source needs).
   */
  compilerOptions: Record<string, unknown>;
  files: Record<string, string>;
  viteConfig: string;
  probes: PackedAppProbe[];
  /**
   * Dev-feedback edits for the dev cell: one page-component edit and one
   * route-module edit, each with the exact source strings and the probe path
   * whose served document must reflect them.
   */
  devEdits: {
    componentFile: string;
    componentFrom: string;
    componentTo: string;
    routeFile: string;
    routeFrom: string;
    routeTo: string;
    probePath: string;
  };
  /** Extra prerendered artifacts asserted in the build cell. */
  prerenderedExtras: string[];
  locationPattern: RegExp;
}

// ─── Probe implementations ──────────────────────────────────────────────────

export async function runGetProbes(spec: PackedAppLegSpec, baseUrl: string): Promise<string> {
  for (const probe of spec.probes) {
    const response = await fetch(`${baseUrl}${probe.path}`);
    const body = await response.text();
    if (response.status !== probe.status) {
      throw new Error(`probe ${probe.path}: status=${response.status}, expected ${probe.status}`);
    }
    for (const marker of probe.markers) assertIncludes(body, marker, `GET ${probe.path}`);
    for (const absent of probe.absentMarkers ?? []) {
      if (body.includes(absent)) {
        throw new Error(`probe ${probe.path}: forbidden marker present: ${absent}`);
      }
    }
  }
  return `${spec.probes.length} HTTP probes green (/, /notes, detail, both 404 channels)`;
}

/** Read the ADR-0129 action counter off a dynamic page's response header. */
export async function actionCount(baseUrl: string): Promise<number> {
  const response = await fetch(`${baseUrl}/notes`);
  await response.text();
  const value = response.headers.get('x-action-count');
  if (value === null) {
    throw new Error('GET /notes carried no x-action-count channel header');
  }
  return Number(value);
}

/** POST /notes/new with a missing title: the action must answer 422. */
export async function postInvalid(baseUrl: string): Promise<string> {
  const before = await actionCount(baseUrl);
  const response = await fetch(`${baseUrl}/notes/new`, {
    method: 'POST',
    body: new URLSearchParams({ body: 'missing the title entirely', intent: 'create' }),
    redirect: 'manual',
  });
  const body = await response.text();
  if (response.status !== 422) {
    throw new Error(`POST /notes/new (missing title): status=${response.status}, expected 422`);
  }
  const after = response.headers.get('x-action-count');
  if (Number(after) !== before + 1) {
    throw new Error(
      `POST /notes/new (missing title): x-action-count=${after}, expected ${before + 1}`,
    );
  }
  assertIncludes(body, 'title must be at least 3 characters', 'POST /notes/new 422 re-render');
  return `422 with validation error, x-action-count ${before} -> ${after}`;
}

/** POST /notes/new with a valid body: 303 PRG to the detail page. */
export async function postValid(spec: PackedAppLegSpec, baseUrl: string): Promise<string> {
  const before = await actionCount(baseUrl);
  const response = await fetch(`${baseUrl}/notes/new`, {
    method: 'POST',
    body: new URLSearchParams({
      title: 'Packed consumer proof note',
      body: 'created over the wire',
      intent: 'create',
    }),
    redirect: 'manual',
  });
  await response.text();
  if (response.status !== 303) {
    throw new Error(`POST /notes/new (valid): status=${response.status}, expected 303`);
  }
  const location = response.headers.get('location') ?? '';
  if (!spec.locationPattern.test(location)) {
    throw new Error(
      `POST /notes/new (valid): Location=${location}, expected ${spec.locationPattern}`,
    );
  }
  const after = response.headers.get('x-action-count');
  if (Number(after) !== before + 1) {
    throw new Error(`POST /notes/new (valid): x-action-count=${after}, expected ${before + 1}`);
  }
  // Follow the PRG target: the detail page must render the created note.
  const followed = await fetch(`${baseUrl}${location}`);
  const body = await followed.text();
  if (followed.status !== 200) {
    throw new Error(`PRG target ${location}: status=${followed.status}, expected 200`);
  }
  assertIncludes(body, 'Packed consumer proof note', `PRG target ${location}`);
  return `303 -> ${location}, PRG target renders the created note`;
}

// ─── Browser continuation probe runners ─────────────────────────────────────

/**
 * What a browser probe invocation was proving, and against which URL —
 * reported on failure so a harness kill is attributable without the log.
 */
export interface BrowserProbeContext {
  /** Packed-consumer cell / phase the probe belongs to. */
  phase: string;
  renderer: PackedAppRenderer;
  browser: string;
  /** Page the generated probe loads (always `<baseUrl>/notes`). */
  url: string;
}

/**
 * Classify a failed browser-probe subprocess BY KIND before printing its
 * output. Run 39216159302 reported a Firefox continuation probe as a
 * generic cell failure, but the 300000ms line was the harness abort and the
 * child's last output was Playwright's teardown error ("Target page, context
 * or browser has been closed") — the kill, not the cause. The kind decides
 * the disposition:
 *
 *   PROBE-TIMEOUT       the probe process was aborted at BROWSER_TIMEOUT_MS
 *                       (engine/probe timeout — NOT a product assertion
 *                       failure);
 *   PROBE-WAIT-TIMEOUT  a probe-level wait (page.waitForFunction) exceeded
 *                       its own limit (a readiness observation that never
 *                       held — not an assertion mismatch either);
 *   ASSERTION-FAILURE   the probe ran to its own verdict and failed it.
 */
export function classifyBrowserProbeFailure(
  probe: ProcessRunResult,
  context: BrowserProbeContext,
): { kind: 'PROBE-TIMEOUT' | 'PROBE-WAIT-TIMEOUT' | 'ASSERTION-FAILURE'; summary: string } {
  const where =
    'phase=' +
    context.phase +
    ' renderer=' +
    context.renderer +
    ' engine=' +
    context.browser +
    ' url=' +
    context.url;
  if (probe.timedOut === true) {
    return {
      kind: 'PROBE-TIMEOUT',
      summary:
        '[PROBE-TIMEOUT] ' +
        where +
        ' limitMs=' +
        BROWSER_TIMEOUT_MS +
        ' — the harness ' +
        'aborted the browser probe before it finished; this is an engine/probe timeout, ' +
        'not a product assertion failure (the captured tail is teardown output, not a verdict).',
    };
  }
  const waitTimeout = probe.output.match(/Timeout (\d+)ms exceeded/);
  if (waitTimeout) {
    return {
      kind: 'PROBE-WAIT-TIMEOUT',
      summary:
        '[PROBE-WAIT-TIMEOUT] ' +
        where +
        ' after=' +
        waitTimeout[1] +
        'ms — a probe ' +
        'ready-wait exceeded its own limit; classified as a probe timeout, not an ' +
        'assertion mismatch.',
    };
  }
  return {
    kind: 'ASSERTION-FAILURE',
    summary: '[ASSERTION-FAILURE] ' + where + ' — the probe ran and its assertion failed.',
  };
}

/** The one failure line per browser probe: kind, then output tail. */
function describeBrowserProbeFailure(
  probe: ProcessRunResult,
  context: BrowserProbeContext,
): string {
  const classified = classifyBrowserProbeFailure(probe, context);
  return (
    context.renderer +
    ' / ' +
    context.browser +
    ' / ' +
    classified.kind +
    ':\n' +
    classified.summary +
    '\n' +
    '--- probe output (tail) ---\n' +
    probe.output.slice(-2000)
  );
}

/**
 * Run the generated Playwright continuation probe against one already-serving
 * base URL (cli/start or the dev server). The probe itself asserts native
 * continuation: the compiled kernel claims the island DSD, node identity
 * survives interaction, and no full reload happens.
 */
export async function runBrowserContinuationProbe(
  tmp: string,
  baseUrl: string,
  leg: PackedAppRenderer,
  phase = 'browser-continuation',
): Promise<string> {
  // Packed three-browser matrix: every browser runs as its own probe
  // invocation with its own OK marker; any single browser failure
  // fails the cell (no workspace-fixture inference, no shared-browser pass).
  const passed: string[] = [];
  const failures: string[] = [];
  for (const browserName of PACKED_BROWSERS) {
    const probe = await runProcess(
      process.execPath,
      [join(tmp, 'pw-continuation-probe.ts'), baseUrl, leg, browserName],
      tmp,
      { timeoutMs: BROWSER_TIMEOUT_MS },
    );
    const marker = 'BROWSER-CONTINUATION-OK ' + leg + ' ' + browserName;
    if (probe.success && probe.output.includes(marker)) {
      passed.push(leg + ' / ' + browserName + ' / pass');
    } else {
      failures.push(
        describeBrowserProbeFailure(probe, {
          phase,
          renderer: leg,
          browser: browserName,
          url: baseUrl + '/notes',
        }),
      );
    }
  }
  for (const line of [...passed, ...failures]) console.log(line);
  if (failures.length > 0) {
    throw new Error(
      'Browser continuation probe failed (' +
        failures.length +
        '/' +
        PACKED_BROWSERS.length +
        ' browsers):\n' +
        failures.join('\n'),
    );
  }
  return passed.join('; ');
}

/**
 * Settle the vite dev server's one-time cold-cache dependency optimization
 * (and its forced full reload) before the dev-mode continuation probe runs.
 * Failing to warm up would make the probe attribute a vite cold-start reload
 * to the island lifecycle — a false product defect.
 */
export async function runDevWarmupProbe(tmp: string, baseUrl: string, leg: PackedAppRenderer) {
  const probe = await runProcess(
    process.execPath,
    [join(tmp, 'pw-dev-warmup-probe.ts'), baseUrl, leg],
    tmp,
    { timeoutMs: BROWSER_TIMEOUT_MS },
  );
  if (!probe.success || !probe.output.includes(`DEV-WARMUP-OK ${leg}`)) {
    // Same classification as the continuation probe: a harness kill is an
    // engine/probe timeout, not an assertion failure of the warm-up.
    throw new Error(
      'Dev warm-up probe failed:\n' +
        describeBrowserProbeFailure(probe, {
          phase: 'dev-warmup',
          renderer: leg,
          browser: 'chromium',
          url: baseUrl + '/notes',
        }),
    );
  }
}
