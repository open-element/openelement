/**
 * published-consumer-registry.ts — the npm-registry and jsDelivr availability
 * probes of tools/release/published-consumer-qualification.ts.
 *
 * Fail closed: only a CONFIRMED registry 200 whose payload confirms the exact
 * version admits the release; a confirmed 404 is FAIL; timeout, DNS/network
 * failure, 5xx and malformed responses are UNKNOWN — all non-PASS verdicts exit
 * non-zero.
 */

import { formatError } from '@openelement/element';
type GateVerdict = 'PASS' | 'FAIL' | 'UNKNOWN';

export interface GateDecision {
  readonly verdict: GateVerdict;
  /** Human-readable evidence or diagnostic behind the verdict. */
  readonly reason: string;
}

export function pass(reason: string): GateDecision {
  return { verdict: 'PASS', reason };
}

export function fail(reason: string): GateDecision {
  return { verdict: 'FAIL', reason };
}

export function unknown(reason: string): GateDecision {
  return { verdict: 'UNKNOWN', reason };
}

export function admitsRelease(decision: GateDecision): boolean {
  return decision.verdict === 'PASS';
}

/** Injectable HTTP probe shape: status code plus raw body text. */
interface RegistryFetchResponse {
  status: number;
  body: string;
}

export type RegistryFetcher = (url: string) => Promise<RegistryFetchResponse>;

const PROBE_TIMEOUT_MS = 15_000;

/** Real network probe; the only IO behind the availability decisions. */
async function httpProbe(url: string): Promise<RegistryFetchResponse> {
  const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  return { status: response.status, body: await response.text() };
}

/**
 * Classify a registry `GET /{name}/{version}` response. PASS requires a 200
 * whose JSON payload confirms the exact requested version; a 404 is confirmed
 * absence (FAIL); every other status, a malformed body, or a payload that
 * does not confirm the version is UNKNOWN — infra uncertainty, fail closed.
 */
export function classifyRegistryResponse(
  name: string,
  version: string,
  status: number,
  body: string,
): GateDecision {
  if (status === 404) {
    return fail(`confirmed absence: ${name}@${version} is not published on npm (registry 404)`);
  }
  if (status !== 200) {
    return unknown(
      `registry returned HTTP ${status} for ${name}@${version}; availability cannot be confirmed`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    return unknown(`malformed registry response for ${name}@${version}; not valid JSON`);
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    (parsed as { version?: unknown }).version !== version
  ) {
    return unknown(`registry response for ${name}@${version} does not confirm version ${version}`);
  }
  return pass(`${name}@${version} confirmed on npm (registry 200, version payload match)`);
}

/**
 * npm availability verdict for the release gate. Network exceptions
 * (DNS failure, timeout, reset) are UNKNOWN, never "absent".
 */
export async function npmAvailabilityDecision(
  name: string,
  version: string,
  fetcher: RegistryFetcher = httpProbe,
): Promise<GateDecision> {
  const url = `https://registry.npmjs.org/${name}/${version}`;
  let response: RegistryFetchResponse;
  try {
    response = await fetcher(url);
  } catch (error) {
    return unknown(`registry probe for ${name}@${version} failed: ${formatError(error)}`);
  }
  return classifyRegistryResponse(name, version, response.status, response.body);
}

/**
 * Classify a jsDelivr CDN response for the browser-safe export. PASS requires
 * a 200 with a non-empty body; a 404 means the CDN artifact for a published
 * package is missing (FAIL); anything else is UNKNOWN.
 */
function classifyCdnResponse(version: string, status: number, body: string): GateDecision {
  if (status === 404) {
    return fail(`CDN artifact missing: jsDelivr 404 for @openelement/element@${version}/+esm`);
  }
  if (status !== 200) {
    return unknown(
      `jsDelivr returned HTTP ${status} for @openelement/element@${version}; CDN availability cannot be confirmed`,
    );
  }
  if (body.trim().length === 0) {
    return fail(
      `jsDelivr returned an empty browser-safe export for @openelement/element@${version}`,
    );
  }
  return pass(
    `jsDelivr browser-safe export confirmed for @openelement/element@${version} (${Buffer.byteLength(body)} bytes)`,
  );
}

/** jsDelivr CDN availability verdict for the release gate. */
export async function cdnAvailabilityDecision(
  version: string,
  fetcher: RegistryFetcher = httpProbe,
): Promise<GateDecision> {
  const url = `https://cdn.jsdelivr.net/npm/@openelement/element@${version}/+esm`;
  let response: RegistryFetchResponse;
  try {
    response = await fetcher(url);
  } catch (error) {
    return unknown(
      `jsDelivr probe for @openelement/element@${version} failed: ${formatError(error)}`,
    );
  }
  return classifyCdnResponse(version, response.status, response.body);
}
