/**
 * consumer-packaged-starter-constants.ts — the repository root and the harness
 * budgets shared by the split modules of the packed-artifact starter consumer
 * walkthrough (tools/release/consumer-packaged-starter.ts). A harness budget is
 * never an assertion: each value sizes a constrained-network install, the real
 * SSG build, or the shared dev/start/browser readiness ceiling.
 */

import { resolve } from 'node:path';

export const repoRoot = resolve(import.meta.dirname!, '../..');
// Generous ceiling for the starter's real SSG build (vite + nitro); a hung
// packed adapter must fail the tool instead of stalling CI forever.
export const BUILD_TIMEOUT_MS = 10 * 60_000;
// A harness budget, never an assertion: a hermetic cold-cache install must be
// able to download the full external tree (vite, typescript, hono). Measured
// 2026-11-23 at ~75KB/s registry throughput, that tree needs >5 minutes, so the
// budget is sized for constrained networks instead of misreading slowness as
// breakage.
export const NPM_INSTALL_TIMEOUT_MS = 20 * 60_000;
export const BROWSER_TIMEOUT_MS = 5 * 60_000;
// One browser per probe invocation so every starter x browser pair is an
// individually identifiable PASS/FAIL unit in the gate output.
export const PACKED_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;
// Cold-cache vite dev can take well over a minute before the first SSR
// response; the dev/start/browser legs share this readiness ceiling.
export const SERVER_READY_TIMEOUT_MS = 3 * 60_000;

// ─── Dependency-surface boundary helpers ────────────────────────────────────
