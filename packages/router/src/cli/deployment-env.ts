/**
 * Deployment environment parsing for the `start`/`preview` server.
 *
 * The serve env is a system boundary (an operator types it), but the two
 * origin-policy knobs historically had no validation: `OPEN_ELEMENT_TRUST_PROXY`
 * had to be exactly `'1'` and every other non-empty value was silently ignored,
 * while `OPEN_ELEMENT_PUBLIC_ORIGIN` was passed through even when it could not
 * be an origin.
 *
 * This parser keeps that policy byte-for-byte — a deployment configured today
 * resolves to the same {@link DeploymentEnv} — and returns an additive
 * `warnings` list the caller prints, so a typo becomes diagnosable instead of
 * being indistinguishable from "unset". Failing closed on an unrecognized value
 * would change behaviour for existing deployments and is deliberately NOT done
 * here; that is a recorded Owner decision in the API audit, not a silent
 * hardening.
 */
export interface DeploymentEnv {
  /** Absolute origin the browser sees; omitted when unset or empty. */
  publicOrigin?: string;
  /** True only for the exact accepted value `'1'`. */
  trustProxy: boolean;
}

export interface DeploymentEnvParse {
  /** The exact origin policy the server runs (unchanged from before validation). */
  env: DeploymentEnv;
  /** Additive diagnostics for values the policy silently ignores. */
  warnings: string[];
}

const TRUST_PROXY_ACCEPTED = new Set(['1', '0']);

/**
 * Parse the serve env. Pure: it never reads `process.env`, never throws, and
 * always returns the same policy the pre-validation code produced.
 */
export function parseDeploymentEnv(source: Record<string, string | undefined>): DeploymentEnvParse {
  const warnings: string[] = [];

  const rawOrigin = source['OPEN_ELEMENT_PUBLIC_ORIGIN'];
  const publicOrigin = rawOrigin === undefined || rawOrigin === '' ? undefined : rawOrigin;
  if (publicOrigin !== undefined) {
    try {
      new URL(publicOrigin);
    } catch {
      warnings.push(
        `OPEN_ELEMENT_PUBLIC_ORIGIN=${JSON.stringify(publicOrigin)} is not an absolute URL; ` +
          'the server uses it verbatim (browser origins may never match)',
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
