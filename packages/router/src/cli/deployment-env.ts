/**
 * Deployment environment parsing for the `start`/`preview` server.
 *
 * The serve env is a system boundary (an operator types it), but the two
 * origin-policy knobs historically had no validation: `OPEN_ELEMENT_TRUST_PROXY`
 * had to be exactly `'1'` and every other non-empty value was silently ignored,
 * while `OPEN_ELEMENT_PUBLIC_ORIGIN` was passed through even when it could not
 * be an origin.
 *
 * This parser validates `OPEN_ELEMENT_PUBLIC_ORIGIN` as a strict bare http(s)
 * origin and rejects malformed values (path, query, fragment, credentials or
 * non-URLs) instead of forwarding them to the server, and returns a `warnings`
 * list the caller prints so the rejection is diagnosable instead of being
 * indistinguishable from "unset".
 */
import { parseBareOrigin } from '../internal/bare-origin.ts';

export { parseBareOrigin };

export interface DeploymentEnv {
  /** Absolute origin the browser sees; omitted when unset or empty. */
  publicOrigin?: string;
  /** True only for the exact accepted value `'1'`. */
  trustProxy: boolean;
}

export interface DeploymentEnvParse {
  /** The validated origin policy the server runs. */
  env: DeploymentEnv;
  /** Diagnostics for values the parser rejects or ignores. */
  warnings: string[];
}

const TRUST_PROXY_ACCEPTED = new Set(['1', '0']);

/**
 * Parse the serve env. Pure: it never reads `process.env` and never throws.
 * Invalid `OPEN_ELEMENT_PUBLIC_ORIGIN` values are omitted from the policy with
 * a warning rather than passed through to the request origin comparison.
 */
export function parseDeploymentEnv(source: Record<string, string | undefined>): DeploymentEnvParse {
  const warnings: string[] = [];

  const rawOrigin = source['OPEN_ELEMENT_PUBLIC_ORIGIN'];
  let publicOrigin: string | undefined;
  if (rawOrigin !== undefined && rawOrigin !== '') {
    try {
      publicOrigin = parseBareOrigin(rawOrigin);
    } catch {
      warnings.push(
        `OPEN_ELEMENT_PUBLIC_ORIGIN=${JSON.stringify(rawOrigin)} is not a bare http(s) origin ` +
          '(no path, query, fragment or credentials); the server ignores it',
      );
    }
  }

  const rawTrustProxy = source['OPEN_ELEMENT_TRUST_PROXY'];
  if (
    rawTrustProxy !== undefined &&
    rawTrustProxy !== '' &&
    !TRUST_PROXY_ACCEPTED.has(rawTrustProxy)
  ) {
    warnings.push(
      `OPEN_ELEMENT_TRUST_PROXY=${JSON.stringify(rawTrustProxy)} is ignored: only "1" enables ` +
        'Forwarded/X-Forwarded-* trust ("0" disables it)',
    );
  }

  return {
    env: {
      ...(publicOrigin === undefined ? {} : { publicOrigin }),
      trustProxy: rawTrustProxy === '1',
    },
    warnings,
  };
}
