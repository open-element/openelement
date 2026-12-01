/**
 * consumer-packaged-unocss-assertions.ts — the staging and page-shape
 * assertions of the packed-artifact UnoCSS consumer walkthrough
 * (tools/release/consumer-packaged-unocss.ts): the hermetic-resolution check,
 * the probe-token uniqueness guard, and the page fetch/poll helpers plus the
 * two stylesheet-channel URL readers the dev session asserts over the wire.
 */

import { readdirSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { DEV_FEEDBACK_TIMEOUT_MS, repoRoot } from './consumer-packaged-unocss-constants.ts';

export async function assertNoRepositoryResolution(nodeModules: string): Promise<void> {
  const candidates: string[] = [];
  for (const entry of readdirSync(nodeModules, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = join(nodeModules, entry.name);
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      for (const nested of readdirSync(path, { withFileTypes: true })) {
        candidates.push(join(path, nested.name));
      }
    } else {
      candidates.push(path);
    }
  }
  for (const path of candidates) {
    const resolved = await realpath(path).catch(() => path);
    if (resolved === repoRoot || resolved.startsWith(`${repoRoot}/`)) {
      throw new Error(`The packed consumer resolved a dependency into the repository: ${path}`);
    }
  }
}

/**
 * The probe tokens whose EXCLUSIVITY the shadow-layout assertions rely on:
 * each must appear in exactly one staged app source, or a rule carried by the
 * enclosing layout could satisfy the nested-page measurement without any
 * shadow delivery (the false pass the leg exists to rule out).
 */
export function assertProbeTokenUniqueness(files: Record<string, string>): void {
  const exclusives: ReadonlyArray<readonly [token: string, owner: string]> = [
    ['p-9', 'app/components/probe-nested-page.tsx'],
    ['probe-nested-utility', 'app/components/probe-nested-page.tsx'],
    ['p-5', 'app/components/probe-shadow-layout.tsx'],
    ['probe-layout-shell', 'app/components/probe-shadow-layout.tsx'],
  ];
  for (const [token, owner] of exclusives) {
    for (const [path, text] of Object.entries(files)) {
      if (path === owner) continue;
      if (text.includes(token)) {
        throw new Error(
          `probe token "${token}" must be unique to ${owner}, but ${path} also carries it — ` +
            'a shared rule could satisfy the shadow-layout probe without a shadow delivery',
        );
      }
    }
  }
}

/** One fetched page: status plus body text. */
export interface FetchedPage {
  readonly status: number;
  readonly text: string;
}

export async function fetchPage(baseUrl: string, path: string): Promise<FetchedPage> {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, text: await response.text() };
}

/**
 * Poll one URL until `accept` holds. A timed-out poll throws — an edit that
 * never reaches the served output is a FAIL, never a silent PASS.
 */
export async function pollPage(
  baseUrl: string,
  path: string,
  label: string,
  accept: (page: FetchedPage) => boolean,
  describe: (page: FetchedPage) => string,
  timeoutMs = DEV_FEEDBACK_TIMEOUT_MS,
): Promise<FetchedPage> {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response yet';
  while (Date.now() < deadline) {
    try {
      const page = await fetchPage(baseUrl, path);
      if (accept(page)) return page;
      last = describe(page);
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 400));
  }
  throw new Error(`${label}: state not reached within ${timeoutMs}ms (last: ${last})`);
}

/** The document sheet URL the dev head links (`…unocss-document.<version>.css`). */
export function documentSheetUrl(html: string): string | undefined {
  return /<link rel="stylesheet" href="([^"]*unocss-document\.[^"]+\.css)"/.exec(html)?.[1];
}

/** The component sheet URL a dev DSD declares (`…unocss-components.current.css`). */
export function componentSheetUrl(html: string): string | undefined {
  return /href="([^"]*unocss-components\.[^"]+\.css)"/.exec(html)?.[1];
}
