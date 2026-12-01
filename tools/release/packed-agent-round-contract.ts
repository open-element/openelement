/**
 * Agent-round contract: the probe route/component/sheet/tag/code anchors, the diagnostics file and docs-origin constants, the round options/transcript/style-fix-plan types and the two error classes.
 */
/** The documented failure class the round introduces (refused style source). */
export const AGENT_ROUND_CODE = 'OE_ISLAND_DESCRIPTOR_SHAPE';

/** The probe route: a new route file is discovered by convention, no config. */
export const AGENT_PROBE_ROUTE = 'app/routes/agent-probe.tsx';
/** The deliberately broken component the route renders. */
export const AGENT_PROBE_COMPONENT = 'app/components/agent-probe-card.tsx';
/** The sheet the fix creates (the admitted style source form). */
export const AGENT_PROBE_SHEET = 'app/components/agent-probe-card.css';
/** The probe tag — the token the delivered rule and the built markup carry. */
export const AGENT_PROBE_TAG = 'agent-probe-card';
/** Copy marker proving the repaired page actually rendered. */
export const AGENT_PROBE_MARKER = 'Agent workflow probe';
/** The build's machine-readable exit document (relative to the app root). */
export const AGENT_DIAGNOSTICS_FILE = '.openElement/agent-round-diagnostics.json';

/**
 * The public error reference the failing code must be documented on. This is
 * the docs surface the envelope's code names — `/errors` is the published
 * catalogue "every `OEC####` / `OE_*` diagnostic code with its message"
 * (`www/public/llms.txt`, the published consumer index).
 */
export const DOCS_ERROR_REFERENCE_PATH = '/errors';

/** The public docs origin; overridable for hermetic or mirrored runs. */
export const DEFAULT_DOCS_ORIGIN = 'https://openelement.org';

/**
 * Upper bound on the docs lookup. An external outage must fail the round in
 * bounded time with the external attribution, not hang the packed gate.
 */
export const DOCS_FETCH_TIMEOUT_MS = 30_000;

/** One command's outcome, the shape `runProcess` in the shared module returns. */
export interface AgentRoundCommandResult {
  success: boolean;
  output: string;
}

export interface AgentRoundOptions {
  /** The installed consumer app (the packed starter) the round operates on. */
  appDir: string;
  /** Run one command inside the app; the caller owns process wiring. */
  run(command: string, args: readonly string[], label: string): Promise<AgentRoundCommandResult>;
  /** Progress output; defaults to stdout. */
  log?(line: string): void;
  /** Injected for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Public docs origin; defaults to {@linkcode DEFAULT_DOCS_ORIGIN}. */
  docsOrigin?: string;
  /**
   * What an UNREACHABLE docs origin means. `'fail'` (default) fails the round
   * with DocsUnreachableError, labelled "docs origin unreachable (external)" —
   * an availability failure, not a candidate defect. `'skip'` records a loud
   * skip for an explicitly offline run only. A docs page that RESOLVES but is
   * missing or does not carry the code is a candidate defect and always fails;
   * it is never skippable.
   */
  docsWhenUnreachable?: 'fail' | 'skip';
}

/** What the round leaves behind for the gate log (the closure evidence). */
export interface AgentRoundTranscript {
  failureCode: string;
  failureMessage: string;
  fixHint: string;
  docs: { status: 'resolved' | 'skipped'; url?: string; detail: string };
  brokenBuildFailed: true;
  fixedBuildClean: true;
  deliveredRule: string;
}

/** The fix the public artifacts prescribe, in applicable form. */
export interface StyleFixPlan {
  /** App-relative path of the `.css` sheet the fix writes. */
  sheetPath: string;
  /** The relative `.css` specifier the sidecar's `styles` arrays. */
  stylesSpecifier: string;
}

/** A coded failure the round refuses to continue past. */
export class AgentRoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentRoundError';
  }
}

/**
 * The public docs origin could not be reached at all (offline, DNS, TLS,
 * timeout) — EXTERNAL, i.e. not evidence about the candidate. The round fails
 * with this class by default so the gate log can distinguish an outage from a
 * candidate docs defect; only an explicit offline run may skip it.
 */
export class DocsUnreachableError extends AgentRoundError {
  constructor(message: string) {
    super(message);
    this.name = 'DocsUnreachableError';
  }
}
