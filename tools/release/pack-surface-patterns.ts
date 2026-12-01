/**
 * Pack-surface patterns: the repository-path / ADR / global-write / seam-install detectors, the scan extensions, the severity/violation types and the blocking/advisory partition.
 */
/**
 * Repository directories a consumer cannot resolve. Matching requires a
 * directory boundary, so prose like "tests, HMR" or a consumer's own
 * `docs/guide/` path does not trip it. The captured directory name is group 1.
 *
 * N2: the original single pattern only saw the bare `dir/segment` form. It
 * missed every spelling a path can take in shipped text — `./packages/…`,
 * `../packages/…`, absolute host/CI paths (`/Users/…/packages/…`,
 * `C:\repo\packages\…`), installed-copy paths (`node_modules/packages/…`) and
 * the `.zcode/` internal ledger — so a repository-internal reference could
 * ship simply by being prefixed. The three patterns below cover the forms and
 * are matched after backslash normalization.
 */
const REPO_DIRECTORY = String.raw`(?:packages|tools|www|apps|tests|benchmarks|docs|\.zcode)`;

/** One path component (a directory name or the leaf file name). */
const PATH_SEGMENT = String.raw`[A-Za-z0-9._-]+`;

/** Token start: the match must not continue a larger name or a path segment. */
const TOKEN_BOUNDARY = String.raw`(?:^|[^A-Za-z0-9_$./-])`;

/** Machine-local absolute roots a repo path can be buried under. */
const ABSOLUTE_ROOT = String.raw`(?:/(?:Users|home|private|tmp|var|opt|mnt|Volumes|root|builds|workspace|scratch|github)|[A-Za-z]:)`;

export const REPO_PATH_PATTERNS: readonly RegExp[] = [
  // Bare, `./` and `../` forms: `packages/x`, `./packages/x`, `../tools/x`.
  new RegExp(String.raw`${TOKEN_BOUNDARY}(?:\.{1,2}/)?(${REPO_DIRECTORY})/${PATH_SEGMENT}`),
  // Absolute forms: `/Users/dev/repo/packages/x`, `/home/runner/work/tools/x`,
  // `C:/repo/www/x` (Windows originates as `C:\repo\www\x`; normalized first).
  // The root token is followed by slash-prefixed segments, so the directory
  // must be reached through the machine root — public URLs stay unflagged.
  new RegExp(
    String.raw`${TOKEN_BOUNDARY}${ABSOLUTE_ROOT}(?:/${PATH_SEGMENT})*/(${REPO_DIRECTORY})/${PATH_SEGMENT}`,
  ),
  // Installed-copy forms: `node_modules/packages/x`, optionally nested in a
  // longer path (`/app/node_modules/packages/x`).
  new RegExp(
    String.raw`(?:^|[^A-Za-z0-9_$.-])node_modules/(?:[A-Za-z0-9._$-]+/)*(${REPO_DIRECTORY})/${PATH_SEGMENT}`,
  ),
];

/** Decision-record vocabulary (`ADR-0143`, `ADR 0143`, `ADRs`). */
export const ADR_PATTERN = /\bADRs?\b|ADR[- ]\d{4}/;

/** A write to a well-known global at the head of a module-scope statement. */
export const GLOBAL_WRITE_PATTERN =
  /^(?:globalThis|window|document|customElements|self)\s*(?:\.\s*[A-Za-z_$][\w$]*\s*=|\[)|^Object\.defineProperty\(\s*(?:globalThis|window|document|customElements)\b/;

/**
 * A seam install at module scope: an `install<Something>(...)` call. The
 * naming is the codebase's install convention (`installHydrationExecutor` in
 * hydrate-seam.ts), and it is the shape a tree-shaking bundler silently drops
 * (#1425): the call has no used export to keep it, so a package that declares
 * the module side-effect-free loses the install while still shipping. Narrow
 * on purpose — a module-scope factory call (`createLogger()`) is not an
 * install and stays out of this class, so Router's pure reachability imports
 * are not flagged.
 */
export const SEAM_INSTALL_PATTERN = /^install[A-Z][A-Za-z0-9_$]*\s*\(/;

/** Text members worth scanning: shipped code, declarations, docs, styles. */
export const SCAN_EXTENSIONS = [
  '.js',
  '.mjs',
  '.cjs',
  '.d.ts',
  '.json',
  '.md',
  '.css',
  '.tmpl',
  '.txt',
];

/** Documentation-hygiene findings are advisory; consumer contracts block. */
export type PackSurfaceSeverity = 'blocking' | 'advisory';

export interface PackSurfaceViolation {
  packageName: string;
  path: string;
  line?: number;
  message: string;
  /** Absent means `blocking` — a new violation is fail-closed by default. */
  severity?: PackSurfaceSeverity;
}
