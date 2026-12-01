/**
 * Text-point readers and rewriters: one reader/rewriter pair per stamped file shape (package.json, create version, release state, admitted target, twin fixture, README source line) plus package selection.
 */
import {
  ADMITTED_TARGET_SOURCE,
  ADMITTED_TWIN_FIXTURE,
  PACKAGE_CONFIGS,
  RELEASE_STATE,
  VERSION_SOURCE,
} from './version-bump-targets.ts';

/** The version a package.json declares, or null when absent/invalid. */
export function readConfigVersion(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

/** The version a generated manifest declares, or null when absent/invalid. */
export function readGeneratedManifestVersion(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

/** Rewrite a package.json `version` field in place, preserving formatting. */
export function rewriteConfigVersion(text: string, from: string, to: string): string {
  const pattern = new RegExp(`("version"\\s*:\\s*")${escapeRegExp(from)}(")`);
  if (!pattern.test(text)) {
    throw new Error(`package.json does not declare version "${from}"`);
  }
  return text.replace(pattern, `$1${to}$2`);
}

/** Rewrite the CREATE_VERSION anchor; the other embedded starter pins stay put. */
export function rewriteCreateVersion(text: string, from: string, to: string): string {
  const pattern = new RegExp(`(CREATE_VERSION = ')${escapeRegExp(from)}(')`);
  if (!pattern.test(text)) {
    throw new Error(`CREATE_VERSION anchor for "${from}" not found in ${VERSION_SOURCE}`);
  }
  return text.replace(pattern, `$1${to}$2`);
}

/**
 * Rewrite release-state bookkeeping: `sourceVersion` (bare) and `activeTarget`
 * (`v`-prefixed). The `registry` dist-tags and `latestPrerelease` record what
 * npm serves and are deliberately NOT touched.
 */
export function rewriteReleaseState(text: string, from: string, to: string): string {
  const source = new RegExp(`("sourceVersion"\\s*:\\s*")${escapeRegExp(from)}(")`);
  const target = new RegExp(`("activeTarget"\\s*:\\s*"v)${escapeRegExp(from)}(")`);
  if (!source.test(text) || !target.test(text)) {
    throw new Error(`${RELEASE_STATE} does not carry sourceVersion/activeTarget "${from}"`);
  }
  return text.replace(source, `$1${to}$2`).replace(target, `$1${to}$2`);
}

/** Rewrite the admitted-train constant in the state machine source. */
export function rewriteAdmittedTarget(text: string, from: string, to: string): string {
  const pattern = new RegExp(`(ADMITTED_ACTIVE_TARGET\\s*=\\s*')v${escapeRegExp(from)}(')`);
  if (!pattern.test(text)) {
    throw new Error(`ADMITTED_ACTIVE_TARGET for "v${from}" not found in ${ADMITTED_TARGET_SOURCE}`);
  }
  return text.replace(pattern, `$1v${to}$2`);
}

/**
 * Rewrite the twin test fixture. Every QUOTED occurrence of the source
 * version moves: the pinned state's `sourceVersion`/`activeTarget` and the
 * workspace-versions map. Quote anchoring keeps registry-truth fixtures
 * (e.g. a router `0.41.0-alpha.8` history entry) untouched — they are not
 * substrings of the quoted source token.
 */
export function rewriteTwinFixture(text: string, from: string, to: string): string {
  const bare = `'${from}'`;
  const tagged = `'v${from}'`;
  const bareCount = text.split(bare).length - 1;
  const taggedCount = text.split(tagged).length - 1;
  if (bareCount < 1 || taggedCount < 1) {
    throw new Error(
      `${ADMITTED_TWIN_FIXTURE} does not carry the source version "${from}" ` +
        `(bare: ${bareCount}, v-tagged: ${taggedCount})`,
    );
  }
  return text.split(tagged).join(`'v${to}'`).split(bare).join(`'${to}'`);
}

/** Rewrite one README source-tree sentence, anchored to its bilingual lead. */
export function rewriteReadmeSourceLine(
  text: string,
  from: string,
  to: string,
  anchor: string,
  path: string,
): string {
  const pattern = new RegExp(`(${escapeRegExp(anchor)})${escapeRegExp(from)}(\`)`);
  if (!pattern.test(text)) {
    throw new Error(`${path} does not carry the source-tree line for "${from}"`);
  }
  return text.replace(pattern, `$1${to}$2`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Resolve a `--packages` name list to PACKAGE_CONFIGS paths (T7 per-package mode). */
export function resolvePackageSubset(names: readonly string[]): string[] {
  const byShort = new Map(PACKAGE_CONFIGS.map((path) => [path.split('/')[1], path] as const));
  // Explicit <string, string> keys: the lookup value is a user-typed `--packages`
  // name, so the map must accept any string — the inferred
  // `@openelement/${string}` key type made `get(name)` a type error while the
  // runtime lookup (and its error message below) is exactly this general.
  const byFull = new Map<string, string>(
    PACKAGE_CONFIGS.map((path) => [`@openelement/${path.split('/')[1]}`, path] as const),
  );
  const resolved: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const path = byShort.get(name) ?? byFull.get(name);
    if (!path) {
      throw new Error(
        `unknown package "${name}" (expected ${[...byShort.keys()].join(', ')}, ` +
          'optionally @openelement/-scoped)',
      );
    }
    if (!resolved.includes(path)) resolved.push(path);
  }
  if (resolved.length === 0) throw new Error('--packages needs at least one package name');
  return resolved;
}
