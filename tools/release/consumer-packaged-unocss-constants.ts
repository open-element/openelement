/**
 * consumer-packaged-unocss-constants.ts — the repository root and harness
 * budgets shared by the split modules of the packed-artifact UnoCSS consumer
 * walkthrough (tools/release/consumer-packaged-unocss.ts). A harness budget is
 * never an assertion: the values size a constrained-network install, a real
 * SSG build, a dev boot and a browser matrix.
 */

import { resolve } from 'node:path';

export const repoRoot = resolve(import.meta.dirname!, '../..');
export const INSTALL_TIMEOUT_MS = 5 * 60_000;
export const BUILD_TIMEOUT_MS = 10 * 60_000;
export const SERVER_READY_TIMEOUT_MS = 3 * 60_000;
export const BROWSER_TIMEOUT_MS = 3 * 60_000;
export const DEV_BOOT_TIMEOUT_MS = 3 * 60_000;
export const DEV_FEEDBACK_TIMEOUT_MS = 90_000;
