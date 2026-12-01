/**
 * Pack-surface scans: internal-reference, metadata, bin-target, undocumented-subpath, module-scope-global-write and seam-install rules with their declared-path/glob matchers, scanPackedPackage and the tarball text decoder.
 */
import { type PackedMetadata, packedMetadata } from './npm-manifest.ts';
import type { PackSurfaceViolation } from './pack-surface-patterns.ts';
import {
  ADR_PATTERN,
  GLOBAL_WRITE_PATTERN,
  REPO_PATH_PATTERNS,
  SCAN_EXTENSIONS,
  SEAM_INSTALL_PATTERN,
} from './pack-surface-patterns.ts';

/**
 * Split findings by severity. Only `advisory` findings are non-blocking, and
 * only when a rule explicitly opts in; every other rule stays fail-closed.
 * Exported so the severity contract is machine-verified rather than promised
 * in a comment.
 */
export function partitionViolations(violations: readonly PackSurfaceViolation[]): {
  blocking: PackSurfaceViolation[];
  advisory: PackSurfaceViolation[];
} {
  const blocking: PackSurfaceViolation[] = [];
  const advisory: PackSurfaceViolation[] = [];
  for (const violation of violations) {
    (violation.severity === 'advisory' ? advisory : blocking).push(violation);
  }
  return { blocking, advisory };
}

function isScannable(path: string): boolean {
  return SCAN_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * Repository-internal references in one shipped file. `path` is
 * package-relative; the line number is one-based.
 */
export function findInternalReferences(
  packageName: string,
  path: string,
  text: string,
): PackSurfaceViolation[] {
  const violations: PackSurfaceViolation[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    // Backslash spellings (`packages\router\src\x.ts`, `C:\repo\tools\x`) are
    // the same reference; normalize for matching only (line numbers/bytes
    // stay untouched).
    const matchable = line.replaceAll('\\', '/');
    const repoPath = REPO_PATH_PATTERNS.map((pattern) => matchable.match(pattern)).find(
      (match) => match !== null,
    );
    if (repoPath) {
      violations.push({
        packageName,
        path,
        line: index + 1,
        message: `repository-internal path '${repoPath[1]}/' must not ship in an npm artifact`,
        severity: 'advisory',
      });
    }
    if (ADR_PATTERN.test(line)) {
      violations.push({
        packageName,
        path,
        line: index + 1,
        message: 'decision-record citation (ADR) must not ship in an npm artifact',
        severity: 'advisory',
      });
    }
  }
  return violations;
}

/**
 * Facade metadata assertions for one packed manifest. `metadata` is the
 * expected value from packedMetadata(); every field it declares must be
 * present and equal in the packed manifest.
 */
export function findMetadataViolations(
  packageName: string,
  packageJson: Record<string, unknown>,
  metadata: PackedMetadata,
): PackSurfaceViolation[] {
  const violations: PackSurfaceViolation[] = [];
  const fail = (field: string, expected: unknown): void => {
    violations.push({
      packageName,
      path: 'package.json',
      message: `${field} must be ${JSON.stringify(expected)}, got ${JSON.stringify(
        packageJson[field] ?? null,
      )}`,
    });
  };
  if (packageJson.homepage !== metadata.homepage) fail('homepage', metadata.homepage);
  // H6: description rides the same parity — a package missing from
  // PACKAGE_DESCRIPTIONS packed with the key dropped (JSON.stringify omits
  // undefined), which this assertion catches. Guarded: a future package with
  // no declared description stays exempt rather than failing closed here.
  if (metadata.description !== undefined && packageJson.description !== metadata.description) {
    fail('description', metadata.description);
  }
  if (JSON.stringify(packageJson.keywords) !== JSON.stringify(metadata.keywords)) {
    fail('keywords', metadata.keywords);
  }
  if (
    metadata.engines &&
    JSON.stringify(packageJson.engines) !== JSON.stringify(metadata.engines)
  ) {
    fail('engines', metadata.engines);
  }
  if (
    metadata.sideEffects !== undefined &&
    JSON.stringify(packageJson.sideEffects) !== JSON.stringify(metadata.sideEffects)
  ) {
    fail('sideEffects', metadata.sideEffects);
  }
  if (
    metadata.bin !== undefined &&
    JSON.stringify(packageJson.bin) !== JSON.stringify(metadata.bin)
  ) {
    fail('bin', metadata.bin);
  }
  // The CEM publish pointer: a package that ships a Custom Elements Manifest
  // must name it in the packed manifest, or the artifact advertises no
  // component metadata to npm consumers and tooling.
  if (
    metadata.customElements !== undefined &&
    packageJson.customElements !== metadata.customElements
  ) {
    fail('customElements', metadata.customElements);
  }
  return violations;
}

/**
 * Bins the packed manifest declares whose target file is missing from the
 * archive. npm materializes one `.bin` shim per declared bin at install time;
 * a shim pointing at an absent file is a broken command, and the same
 * manifest is the only place a consumer can read the command name from. The
 * declared target is the published `./src/…js` form; the archive member is
 * matched after stripping the leading `./`.
 */
export function findMissingBinTargets(
  packageName: string,
  bin: unknown,
  files: ReadonlyMap<string, string>,
): PackSurfaceViolation[] {
  const targets: string[] = [];
  if (typeof bin === 'string') targets.push(bin);
  else if (bin && typeof bin === 'object') {
    for (const value of Object.values(bin as Record<string, unknown>)) {
      if (typeof value === 'string') targets.push(value);
    }
  }
  const violations: PackSurfaceViolation[] = [];
  for (const target of targets) {
    const member = `package/${target.replace(/^\.\//, '')}`;
    if (!files.has(member)) {
      violations.push({
        packageName,
        path: 'package.json',
        message: `declared bin target '${target}' is missing from the packed archive`,
      });
    }
  }
  return violations;
}

/**
 * Exports subpaths the shipped README never names. The README is the only
 * per-subpath documentation an npm consumer gets, so an undocumented public
 * subpath is a facade gap (#1412 acceptance 4). A README names a subpath
 * either qualified (`@openelement/element/html`) or bare (`/html`), so either
 * form counts as documented.
 */
export function findUndocumentedSubpaths(
  packageName: string,
  exportsMap: unknown,
  readme: string,
): PackSurfaceViolation[] {
  if (!exportsMap || typeof exportsMap !== 'object') return [];
  const violations: PackSurfaceViolation[] = [];
  for (const subpath of Object.keys(exportsMap as Record<string, unknown>)) {
    if (subpath === '.') continue;
    const bare = subpath.replace(/^\.\//, '');
    if (readme.includes(`${packageName}/${bare}`) || readme.includes(subpath)) continue;
    violations.push({
      packageName,
      path: 'README.md',
      message: `public subpath '${packageName}/${bare}' is not documented`,
    });
  }
  return violations;
}

/**
 * Module-scope statements in one module matching `pattern`. Returns the
 * offending source lines.
 *
 * Used with GLOBAL_WRITE_PATTERN for `sideEffects: false`: a write that runs
 * merely because the module was imported would make the claim a lie. Used with
 * SEAM_INSTALL_PATTERN for the same claim on install calls (#1425). Only
 * statements at brace depth 0 AND outside every string/template/regex position
 * are reported: the polyfill banners in `ssr-polyfills.ts` carry
 * `globalThis.customElements = …` inside emitted template literals, which run
 * in a generated entry the consumer opts into, never on importing the shipped
 * module.
 */
export function findModuleScopeGlobalWrites(
  text: string,
  pattern: RegExp = GLOBAL_WRITE_PATTERN,
): string[] {
  const hits: string[] = [];
  let braceDepth = 0;
  let mode: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' = 'code';
  // Brace depth at which each open template-literal `${` sits.
  const interpolationDepths: number[] = [];
  // A line qualifies only when it BEGINS at module scope; the flag is latched
  // at the first non-whitespace character and read at the newline, so a `{`
  // later on the same line cannot retroactively disqualify it.
  let lineStart = 0;
  let lineStartedAtModuleScope = true;
  let lineBecameCode = false;
  let lineText = '';
  const consider = (lineEnd: number): void => {
    if (!lineStartedAtModuleScope || braceDepth !== 0) return;
    const code = lineText.trim();
    if (code !== '' && pattern.test(code)) {
      // Report the real source line so quoted fragments survive.
      hits.push(text.slice(lineStart, lineEnd).trim().slice(0, 140));
    }
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '\n') {
      consider(i);
      lineStart = i + 1;
      lineStartedAtModuleScope = true;
      lineBecameCode = false;
      lineText = '';
      if (mode === 'line') mode = 'code';
      continue;
    }
    if (!lineBecameCode && (ch === ' ' || ch === '\t')) {
      // Leading whitespace: an indented line never starts at module scope.
      lineStartedAtModuleScope = false;
      continue;
    }
    if (!lineBecameCode) {
      lineBecameCode = true;
      lineStartedAtModuleScope = lineStartedAtModuleScope && braceDepth === 0 && mode === 'code';
    }
    if (mode === 'code') lineText += ch;
    if (mode === 'line') continue;
    if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        i++;
      }
      continue;
    }
    if (mode === 'single' || mode === 'double' || mode === 'template') {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (mode === 'template' && ch === '$' && next === '{') {
        mode = 'code';
        i++;
        braceDepth++;
        interpolationDepths.push(braceDepth);
        continue;
      }
      const quote = mode === 'single' ? "'" : mode === 'double' ? '"' : '`';
      if (ch === quote) mode = 'code';
      continue;
    }
    // code mode
    if (ch === '/' && next === '/') {
      mode = 'line';
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      mode = 'block';
      i++;
      continue;
    }
    if (ch === "'") mode = 'single';
    else if (ch === '"') mode = 'double';
    else if (ch === '`') mode = 'template';
    else if (ch === '{') braceDepth++;
    else if (ch === '}') {
      if (
        interpolationDepths.length > 0 &&
        braceDepth === interpolationDepths[interpolationDepths.length - 1]
      ) {
        interpolationDepths.pop();
        mode = 'template';
      } else if (braceDepth > 0) braceDepth--;
    }
  }
  consider(text.length);
  return hits;
}

/** Scan one packed package: `files` maps `package/<path>` to shipped text. */
export function scanPackedPackage(
  packageName: string,
  files: ReadonlyMap<string, string>,
): PackSurfaceViolation[] {
  const violations: PackSurfaceViolation[] = [];
  const manifestText = files.get('package/package.json');
  if (!manifestText) {
    return [
      {
        packageName,
        path: 'package.json',
        message: 'packed archive is missing package/package.json',
      },
    ];
  }
  const packageJson = JSON.parse(manifestText) as Record<string, unknown>;
  const metadata = packedMetadata(packageName);
  violations.push(...findMetadataViolations(packageName, packageJson, metadata));
  violations.push(...findMissingBinTargets(packageName, packageJson.bin, files));
  violations.push(
    ...findUndocumentedSubpaths(
      packageName,
      packageJson.exports,
      files.get('package/README.md') ?? '',
    ),
  );
  violations.push(...findUndeclaredSeamInstalls(packageName, packageJson.sideEffects, files));
  for (const [archivePath, text] of files) {
    const path = archivePath.replace(/^package\//, '');
    if (!isScannable(path)) continue;
    violations.push(...findInternalReferences(packageName, path, text));
    if (metadata.sideEffects === false && path.endsWith('.js')) {
      for (const write of findModuleScopeGlobalWrites(text)) {
        violations.push({
          packageName,
          path,
          message: `module-scope global write contradicts "sideEffects": false: ${write}`,
        });
      }
    }
  }
  return violations;
}

/**
 * Module-scope seam installs in one module, reported with the module-scope
 * line that performs them. Reuses the module-scope walker's limits: only calls
 * at brace depth 0 and outside string positions count, so an install written
 * inside a generated template literal (a consumer's emitted entry) is not
 * mistaken for the shipped module's own import-time effect.
 */
export function findModuleScopeSeamInstalls(text: string): string[] {
  return findModuleScopeGlobalWrites(text, SEAM_INSTALL_PATTERN);
}

/**
 * Modules a package ships while declaring them without side effects, yet whose
 * module scope installs a seam (#1425). `sideEffects: false` lets a bundler
 * remove the module body — and the bare import that reaches it — so the
 * install never runs at runtime while the artifact still looks correct. The
 * declaration must name every such module (or the package must declare
 * `sideEffects: true`).
 */
export function findUndeclaredSeamInstalls(
  packageName: string,
  sideEffects: unknown,
  files: ReadonlyMap<string, string>,
): PackSurfaceViolation[] {
  if (sideEffects === true || sideEffects === undefined) return [];
  const declared = Array.isArray(sideEffects)
    ? (sideEffects as unknown[]).filter((entry): entry is string => typeof entry === 'string')
    : [];
  const violations: PackSurfaceViolation[] = [];
  for (const [archivePath, text] of files) {
    const path = archivePath.replace(/^package\//, '');
    if (!path.endsWith('.js')) continue;
    for (const install of findModuleScopeSeamInstalls(text)) {
      if (declared.some((entry) => matchesDeclaredPath(entry, path))) continue;
      violations.push({
        packageName,
        path,
        message:
          `module-scope seam install is declared side-effect-free and would be ` +
          `tree-shaken away: ${install} (declare '${path}' in sideEffects)`,
      });
    }
  }
  return violations;
}

/**
 * Whether one `sideEffects` array entry covers one shipped path. Entries are
 * package-relative (`./src/index.js`); npm matches them as globs, so `*` spans
 * one path segment (`./src/*.js`) and `**` spans any number of them
 * (`./src/**`). The leading `./` is optional in npm's own reading, so it is
 * stripped before matching.
 */
function matchesDeclaredPath(entry: string, path: string): boolean {
  return globToRegExp(entry.replace(/^\.\//, '')).test(path);
}

/** npm-style glob -> anchored RegExp for package-relative paths. */
function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === '*' && pattern[index + 1] === '*') {
      source += '.*';
      index++;
      // A globstar directly before a separator also consumes that separator,
      // so `src/**` covers `src/a.js` (which has no separator after `src`).
      if (pattern[index + 1] === '/') index++;
      continue;
    }
    if (char === '*') {
      source += '[^/]*';
      continue;
    }
    source += escapeRegExp(char);
  }
  return new RegExp(`^${source}$`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Decode one archive member as UTF-8 text, or null when it is binary. */
export function decodeText(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return null;
  }
}
