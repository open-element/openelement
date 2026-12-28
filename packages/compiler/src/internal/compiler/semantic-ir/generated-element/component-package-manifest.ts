/**
 * The consumer-side reader for a package's `componentManifest`: document shape,
 * schema/ABI generation, runtime version range, row shape, phase set, package
 * identity and row uniqueness, plus the per-module row selection and the ONE
 * runtime-range computation shared with the producer's `peerDependencies`.
 *
 * Split out of `component-package.ts` (Alpha18 wave 5); the entry re-exports
 * this module's surface.
 */

import {
  COMPONENT_ABI_VERSION,
  COMPONENT_MANIFEST_SCHEMA_VERSION,
  type ComponentManifest,
  type ComponentManifestComponent,
} from '@openelement/protocol/manifest';
import {
  COMPONENT_ABI_DIAGNOSTIC,
  MANIFEST_LABEL,
  RUNTIME_PACKAGE,
  V1_PHASES,
  type ComponentPackageFacts,
  context,
  fail,
  invalid,
  isNonEmptyString,
  isRecord,
  runtimeLabel,
} from './component-package-contract.ts';

/**
 * Is this specifier a declared style the package can own: `./…` relative to the
 * package root, a `.css` file, and never escaping the package.
 */
function isPackageRelativeCssStyle(specifier: string): boolean {
  return (
    specifier.startsWith('./') &&
    specifier.endsWith('.css') &&
    !specifier.split('/').includes('..') &&
    !specifier.includes('\\')
  );
}

/**
 * Read one row: every required field present and structurally valid, every
 * optional field (when present) a valid declaration. Phase MEMBERSHIP is checked
 * separately because an unknown phase is `PHASE_UNSUPPORTED`, not a malformed
 * document.
 */
function readComponentRow(
  value: unknown,
  index: number,
  input: ComponentPackageFacts,
): ComponentManifestComponent {
  const at = `components[${index}]`;
  if (!isRecord(value)) invalid(`${at} is not an object`, input);
  if (!isNonEmptyString(value.module)) invalid(`${at}.module is not a non-empty string`, input);
  if (!isNonEmptyString(value.export)) invalid(`${at}.export is not a non-empty string`, input);
  if (!isNonEmptyString(value.entry)) invalid(`${at}.entry is not a non-empty string`, input);
  if (!Array.isArray(value.phases) || value.phases.length === 0) {
    invalid(`${at}.phases is not a non-empty array`, input);
  }
  const phases: unknown[] = value.phases;
  for (const phase of phases) {
    if (!isNonEmptyString(phase)) invalid(`${at}.phases contains a non-string member`, input);
  }
  if (value.source !== undefined && !isNonEmptyString(value.source)) {
    invalid(`${at}.source is present but not a non-empty string`, input);
  }
  if (value.styles !== undefined) {
    if (!Array.isArray(value.styles) || !value.styles.every((style) => typeof style === 'string')) {
      invalid(`${at}.styles is present but not a string array`, input);
    }
    for (const style of value.styles as string[]) {
      if (!isPackageRelativeCssStyle(style)) {
        invalid(
          `${at}.styles entry ${JSON.stringify(style)} is not a package-relative "./…" ".css" specifier`,
          input,
        );
      }
    }
  }
  if (value.classCandidates !== undefined) {
    if (
      !Array.isArray(value.classCandidates) ||
      !value.classCandidates.every((candidate) => typeof candidate === 'string')
    ) {
      invalid(`${at}.classCandidates is present but not a string array`, input);
    }
  }
  return value as unknown as ComponentManifestComponent;
}

/**
 * Minimal semantic-version parser (no external `semver` dependency).
 *
 * Supports `X.Y.Z`, `X.Y.Z-<dot-separated prerelease>` and optional `+build`
 * metadata (build metadata is ignored for precedence per semver §10). Numeric
 * core fields and numeric prerelease identifiers reject leading zeroes (semver
 * §9), identifiers are non-empty `[0-9A-Za-z-]` runs, and core fields must fit
 * in a safe integer. Returns `null` for anything unparseable.
 */
interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[] | undefined;
}

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
const NUMERIC_ID = /^\d+$/;

function isValidIdentifier(id: string, numericLeadingZeroAllowed: boolean): boolean {
  if (id.length === 0 || !/^[0-9A-Za-z-]+$/.test(id)) return false;
  if (!numericLeadingZeroAllowed && NUMERIC_ID.test(id) && id.length > 1 && id.startsWith('0')) {
    return false;
  }
  return true;
}

function parseSemver(version: string): ParsedSemver | null {
  if (typeof version !== 'string') return null;
  const match = SEMVER_PATTERN.exec(version);
  if (match === null) return null;
  const [, majorText, minorText, patchText, preText, buildText] = match;
  const major = Number(majorText);
  const minor = Number(minorText);
  const patch = Number(patchText);
  if (![major, minor, patch].every((part) => Number.isSafeInteger(part))) return null;
  if (buildText !== undefined && !buildText.split('.').every((id) => isValidIdentifier(id, true))) {
    return null;
  }
  let prerelease: readonly string[] | undefined;
  if (preText !== undefined) {
    const ids = preText.split('.');
    if (!ids.every((id) => isValidIdentifier(id, false))) return null;
    prerelease = ids;
  }
  return { major, minor, patch, prerelease };
}

/**
 * Semver §11 precedence: compare numeric cores, then a release sorts AFTER its
 * prereleases (`1.0.0-beta.4 < 1.0.0`), then compare prerelease identifiers left
 * to right (numeric < non-numeric; numeric compared numerically so `beta.10 >
 * beta.3`; non-numeric compared by ASCII code unit, never locale order; a
 * shorter list with equal prefix sorts first). Returns negative, zero or positive.
 */
function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.prerelease === undefined && b.prerelease === undefined) return 0;
  if (a.prerelease === undefined) return 1;
  if (b.prerelease === undefined) return -1;
  const idsA = a.prerelease;
  const idsB = b.prerelease;
  const length = Math.max(idsA.length, idsB.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= idsA.length) return -1;
    if (index >= idsB.length) return 1;
    const left = idsA[index]!;
    const right = idsB[index]!;
    if (left === right) continue;
    const leftNumeric = NUMERIC_ID.test(left);
    const rightNumeric = NUMERIC_ID.test(right);
    if (leftNumeric && rightNumeric) return Number(left) < Number(right) ? -1 : 1;
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

/**
 * The `@openelement/element` compatibility range for a package compiled against
 * `compiledAgainstVersion` (spec 05: "Beta 范围必须包含目标预发布版本"; spec 03:
 * must not use `^1.0.0` for `1.0.0-beta.3`):
 *
 * - Prerelease `X.Y.Z-<pre>` → `>=X.Y.Z-<pre> <X.Y.Z` (the upper bound is the
 *   stable core this prerelease precedes, so `0.2.0-beta.1` gets `<0.2.0` and
 *   `1.2.3-beta.1` gets `<1.2.3`). It contains the exact version itself AND later
 *   prereleases on the same core line (`1.0.0-beta.4`, `1.0.0-beta.10` for a
 *   `1.0.0-beta.3` build), while excluding earlier prereleases (`1.0.0-alpha.20`,
 *   `1.0.0-beta.2`), the stable `X.Y.Z` itself and any later line (`1.0.1-beta.1`).
 *   Using `<X.Y.Z` rather than `<X.(Y+1).0` is deliberate: an upper bound at the
 *   next minor/patch line (`<1.0.1-0`) would admit the `1.0.0` stable release,
 *   which has no Beta ABI compatibility evidence. `<X.Y.Z` keeps acceptance to
 *   the exact prerelease line the package was verified against.
 * - Stable `X.Y.Z` with `major > 0` → `>=X.Y.Z <(X+1).0.0` (same-major range).
 * - Stable `0.Y.Z` → `>=0.Y.Z <0.(Y+1).0` (0.x minor is the breaking line).
 *
 * Both bounds are plain semver versions compared by `compareSemver`; whether a
 * prerelease candidate is admitted follows node-semver's comparator rule in
 * {@linkcode satisfiesVersionRange}.
 *
 * @throws TypeError when `compiledAgainstVersion` is not valid semver.
 */
export function runtimeVersionRange(compiledAgainstVersion: string): string {
  const parsed = parseSemver(compiledAgainstVersion);
  if (parsed === null) {
    throw new TypeError(
      `Invalid @openelement/element version ${JSON.stringify(compiledAgainstVersion)}: ` +
        'expected a semantic version X.Y.Z or X.Y.Z-<prerelease>.',
    );
  }
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  if (parsed.prerelease !== undefined) {
    return `>=${core}-${parsed.prerelease.join('.')} <${core}`;
  }
  const upper = parsed.major > 0 ? `${parsed.major + 1}.0.0` : `0.${parsed.minor + 1}.0`;
  return `>=${core} <${upper}`;
}

/**
 * Interval membership for a version against a whitespace-separated list of
 * comparators (`>=`, `<=`, `>`, `<` or bare/`=` equality), following
 * node-semver's comparator rules: a version satisfies the range iff it
 * satisfies EVERY comparator (`cmp(v, bound)` against the bound), and a
 * prerelease candidate is admitted only when at least one comparator bound
 * shares its `[major, minor, patch]` tuple and itself carries a prerelease tag.
 *
 * This matches the `peerDependencies` range npm sees: `1.0.0-beta.4` satisfies
 * `>=1.0.0-beta.3 <1.0.0` (both the candidate and a comparator carry a
 * prerelease on `[1,0,0]`), while a stable range such as `>=1.2.3 <2.0.0`
 * rejects `2.0.0-beta.1` and `1.3.0-beta.1` (no comparator on their tuple
 * carries a prerelease), exactly like node-semver.
 *
 * Fail-closed: an unparseable `version`, an unsupported comparator token or an
 * unparseable bound returns `false` rather than throwing.
 */
export function satisfiesVersionRange(version: string, range: string): boolean {
  const candidate = parseSemver(version);
  if (candidate === null || typeof range !== 'string') return false;
  const trimmed = range.trim();
  if (trimmed === '') return false;
  let prereleaseComparator = false;
  for (const token of trimmed.split(/\s+/)) {
    const match = /^(>=|<=|>|<|=)?(.+)$/.exec(token);
    if (match === null) return false;
    const bound = parseSemver(match[2]!);
    if (bound === null) return false;
    if (
      bound.prerelease !== undefined &&
      candidate.major === bound.major &&
      candidate.minor === bound.minor &&
      candidate.patch === bound.patch
    ) {
      prereleaseComparator = true;
    }
    const cmp = compareSemver(candidate, bound);
    const operator = match[1] ?? '=';
    if (operator === '>=' && cmp < 0) return false;
    if (operator === '<=' && cmp > 0) return false;
    if (operator === '>' && cmp <= 0) return false;
    if (operator === '<' && cmp >= 0) return false;
    if (operator === '=' && cmp !== 0) return false;
  }
  if (candidate.prerelease !== undefined && !prereleaseComparator) return false;
  return true;
}

/**
 * Read and validate a `componentManifest` value against the installed package
 * and the runtime this build resolves. Returns the typed v1 document; throws one
 * coded {@link CompiledElementError} otherwise.
 *
 * Ordered fail-closed checks (first failure wins): document shape →
 * `schemaVersion` generation → `abiVersion` generation → runtime package and
 * version-range compatibility (`runtimeVersionRange(runtime.version)` must
 * contain `input.runtimeVersion`) → component row shape → ABI v1 phase set →
 * package identity agreement → row uniqueness.
 */
export function readComponentManifest(
  value: unknown,
  input: ComponentPackageFacts,
): ComponentManifest {
  if (!isRecord(value)) invalid('componentManifest is not an object', input);
  const schemaVersion = value.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    invalid('componentManifest.schemaVersion is not an integer', input);
  }
  if (schemaVersion !== COMPONENT_MANIFEST_SCHEMA_VERSION) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.SCHEMA_UNSUPPORTED,
      `componentManifest schemaVersion ${String(schemaVersion)} is not supported ` +
        `(expected exactly ${COMPONENT_MANIFEST_SCHEMA_VERSION}; ${context(input)}). ` +
        'Rebuild the package with a matching @openelement/element release, or install a consumer that supports it.',
      MANIFEST_LABEL,
    );
  }
  const abiVersion = value.abiVersion;
  if (typeof abiVersion !== 'number' || !Number.isInteger(abiVersion)) {
    invalid('componentManifest.abiVersion is not an integer', input);
  }
  if (abiVersion !== COMPONENT_ABI_VERSION) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ABI_UNSUPPORTED,
      `componentManifest abiVersion ${String(abiVersion)} is not supported ` +
        `(expected exactly ${COMPONENT_ABI_VERSION}; ${context(input)}). ` +
        'The compiled entry contract changed: rebuild the package against this @openelement/element generation.',
      MANIFEST_LABEL,
    );
  }
  if (!isNonEmptyString(value.packageName) || !isNonEmptyString(value.packageVersion)) {
    invalid('componentManifest.packageName/packageVersion is not a non-empty string', input);
  }
  const runtime = value.runtime;
  if (
    !isRecord(runtime) ||
    !isNonEmptyString(runtime.package) ||
    !isNonEmptyString(runtime.version)
  ) {
    invalid('componentManifest.runtime is not { package: string, version: string }', input);
  }
  if (runtime.package !== RUNTIME_PACKAGE) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      `componentManifest runtime.package is "${runtime.package}" but this build compiles against ` +
        `"${RUNTIME_PACKAGE}" (${context(input)}, consumer runtime ${runtimeLabel(input)}). ` +
        'Rebuild the package against @openelement/element.',
      MANIFEST_LABEL,
    );
  }
  let range: string | undefined;
  try {
    range = runtimeVersionRange(runtime.version);
  } catch {
    range = undefined;
  }
  if (range === undefined || !satisfiesVersionRange(input.runtimeVersion, range)) {
    const expectedRange =
      range ?? 'a valid semantic version range (the manifest runtime.version is not semver)';
    fail(
      COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      `componentManifest runtime.version is "${runtime.version}" (expected @openelement/element ` +
        `range ${expectedRange}) but this build resolves ${runtimeLabel(input)} ` +
        `(${context(input)}). Install an @openelement/element version within range ${expectedRange}, ` +
        `or rebuild the package against ${runtimeLabel(input)}.`,
      MANIFEST_LABEL,
    );
  }
  const components = value.components;
  if (!Array.isArray(components) || components.length === 0) {
    invalid('componentManifest.components is not a non-empty array', input);
  }
  const seen = new Set<string>();
  for (let index = 0; index < components.length; index += 1) {
    const row = readComponentRow(components[index], index, input);
    const identity = `${row.module}#${row.export}`;
    if (seen.has(identity)) {
      invalid(`componentManifest declares duplicate component "${identity}"`, input);
    }
    seen.add(identity);
    if (!samePhases(row.phases)) {
      fail(
        COMPONENT_ABI_DIAGNOSTIC.PHASE_UNSUPPORTED,
        `component "${identity}" declares phases ${JSON.stringify(row.phases)} but ABI v1 ` +
          `requires exactly ${JSON.stringify(V1_PHASES)} (${context(input, row.module)}). ` +
          'Rebuild the package against this ABI generation.',
        MANIFEST_LABEL,
      );
    }
  }
  if (value.packageName !== input.packageName) {
    invalid(
      `componentManifest.packageName is "${value.packageName}" but the installed package is ` +
        `"${input.packageName}"`,
      input,
    );
  }
  if (value.packageVersion !== input.packageVersion) {
    invalid(
      `componentManifest.packageVersion is "${value.packageVersion}" but the installed package ` +
        `version is "${input.packageVersion}" — a stale manifest was shipped`,
      input,
    );
  }
  return value as unknown as ComponentManifest;
}

function samePhases(phases: readonly string[]): boolean {
  return (
    phases.length === V1_PHASES.length && phases.every((phase, index) => phase === V1_PHASES[index])
  );
}

/**
 * The document's rows for one published module specifier, in declared order.
 * Empty means the manifest does not declare this module; the host answers the
 * compiler's resolver with no fact, and the lane's existing
 * `OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED` refusal applies.
 */
export function componentManifestRows(
  manifest: ComponentManifest,
  moduleSpecifier: string,
): readonly ComponentManifestComponent[] {
  return manifest.components.filter((row) => row.module === moduleSpecifier);
}
