/**
 * The page documents and stylesheet one SSG run generated.
 *
 * Why a record rather than a wipe: the output directory also holds files this
 * build does not own — Vite's `public/` copy, the client bundle, the island
 * manifests, and whatever the host's own tooling writes beside the pages — so
 * page pruning uses the preceding run's record of generated documents.
 * Publishing uses the new record written after the routes have their final
 * names. The immutable stylesheet stays reusable in the working directory
 * and reaches the public snapshot only when the current run lists it.
 *
 * The record lives inside the output directory it describes, and every path it
 * carries is validated to resolve inside that directory before it is touched —
 * a truncated, stale, or hand-edited record cannot reach outside.
 *
 * A MISSING record is the first-build shape (nothing to prune). A record that
 * is PRESENT but unusable — unreadable, not JSON, of a foreign version, or
 * without its `pages` array — fails the build closed instead of reading as an
 * empty record: the silent fallback disabled pruning without a trace, so pages
 * a removed route generated survived in the output tree while the build
 * reported success. The version stamp is what makes that distinction possible:
 * an unknown format is refused, never guessed at.
 */
import { readFileSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'pathe';
import { normalizeSeparators } from '@openelement/element/internal/build-utils';
import { buildError, SsgRenderErrorCode } from '../../../internal/error-codes.ts';
import { SPECULATION_FILES, ssgViewTransitionStyleHash } from '../paths.ts';
import { resolveBuildOutputPath, writeBuildOutputFile } from '../build-output-path.ts';

/** Framework-owned, inside the output directory it describes. */
export const SSG_PAGE_MANIFEST = '.openelement/ssg-pages.json';

/**
 * The record format this build writes. {@linkcode readSsgOutputManifest}
 * refuses a record stamped with any other version: an unknown format could
 * carry page paths this reader would delete in the wrong place, and treating
 * it as "nothing recorded" is the silent fail-open this repository forbids for
 * build artifacts.
 */
export const SSG_OUTPUT_MANIFEST_VERSION = 1;

interface SsgOutputManifest {
  pages: string[];
  viewTransitionStyle?: string;
  speculationHeaders?: true;
}

/**
 * One fail-closed refusal of a present-but-unusable record. `cause` keeps the
 * underlying I/O or JSON error for diagnostics.
 */
function invalidOutputManifest(
  manifestPath: string,
  detail: string,
  cause?: Error,
): ReturnType<typeof buildError> {
  return buildError(
    SsgRenderErrorCode.OUTPUT_MANIFEST_INVALID,
    `[openElement] SSG cannot use the previous output record at ${manifestPath}: ${detail}. ` +
      'That record is the only inventory of the page documents the previous run generated, so ' +
      'ignoring it would silently disable pruning (pages from routes this run no longer renders ' +
      'would stay served) and publish a tree this run did not verify. Delete the record to ' +
      'accept a clean rebuild, or rebuild with the openElement version that wrote it.',
    cause ? { cause } : {},
  );
}

/**
 * The previous run's output paths relative to the output directory. A missing
 * record means a first build (or a wiped output directory) and prunes nothing;
 * a record that exists but cannot be read as THIS version's shape throws
 * `OE_SSG_OUTPUT_MANIFEST_INVALID` — never a silent empty record.
 */
export function readSsgOutputManifest(outDir: string): SsgOutputManifest {
  const manifestPath = join(outDir, SSG_PAGE_MANIFEST);
  let raw: string;
  try {
    raw = readFileSync(resolveBuildOutputPath(outDir, SSG_PAGE_MANIFEST), 'utf8');
  } catch (error) {
    // ENOENT: no previous run recorded anything (first build, clean output
    // dir, or a host that wiped the tree). Every other read failure is a
    // record this build cannot trust, so the build stops instead of skipping
    // the prune it can no longer derive.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { pages: [] };
    throw invalidOutputManifest(
      manifestPath,
      'it exists but could not be read',
      error instanceof Error ? error : undefined,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw invalidOutputManifest(
      manifestPath,
      'it is not valid JSON',
      error instanceof Error ? error : undefined,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw invalidOutputManifest(manifestPath, 'it does not carry a record object');
  }
  const record = parsed as {
    version?: unknown;
    pages?: unknown;
    viewTransitionStyle?: unknown;
    speculationHeaders?: unknown;
  };
  if (record.version !== SSG_OUTPUT_MANIFEST_VERSION) {
    throw invalidOutputManifest(
      manifestPath,
      `its version is ${JSON.stringify(record.version)}, not the ${SSG_OUTPUT_MANIFEST_VERSION} this build writes`,
    );
  }
  if (record.speculationHeaders !== undefined && record.speculationHeaders !== true)
    throw invalidOutputManifest(manifestPath, 'invalid speculationHeaders flag');
  if (!Array.isArray(record.pages)) {
    throw invalidOutputManifest(manifestPath, 'its `pages` field is not an array');
  }
  const pages = record.pages.filter((page): page is string => typeof page === 'string');
  const style = record.viewTransitionStyle;
  const result: SsgOutputManifest = { pages };
  if (typeof style === 'string' && ssgViewTransitionStyleHash(style) !== undefined)
    result.viewTransitionStyle = style;
  if (record.speculationHeaders === true) result.speculationHeaders = true;
  return result;
}

/**
 * Resolve one recorded path against the output directory, or `null` when it
 * escapes — which is the answer for absolute paths, `..` traversal, and the
 * output directory itself.
 */
function insideOutDir(root: string, page: string): string | null {
  if (page === '') return null;
  const target = resolve(root, page);
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return target;
}

/**
 * Delete the page documents a previous run generated. Returns the relative paths it
 * removed, so a caller (and a test) can see exactly what the prune touched.
 */
export function pruneSsgOutput(outDir: string, publicFiles: readonly string[] = []): string[] {
  const root = resolve(outDir);
  const removed: string[] = [];
  const { pages, speculationHeaders } = readSsgOutputManifest(outDir);
  if (speculationHeaders) {
    for (const file of SPECULATION_FILES)
      if (!publicFiles.some((path) => path.toLowerCase() === file)) pages.push(file);
  }
  const retained = new Set(publicFiles);
  for (const page of pages) {
    const target = insideOutDir(root, page);
    if (target === null) continue;
    const path = relative(root, target);
    if (retained.has(path)) continue;
    const checked = resolveBuildOutputPath(root, path);
    try {
      rmSync(checked, { force: true });
      removed.push(path);
    } catch {
      // A page that cannot be removed is left for the run to overwrite; the
      // build's own write is the authority on its content either way.
    }
  }
  return removed;
}

/** Record this run's output, replacing whatever the previous run recorded. */
export function writeSsgOutputManifest(
  outDir: string,
  pages: readonly string[],
  viewTransitionStyle: string | undefined,
  speculationHeaders = false,
): void {
  const root = resolve(outDir);
  const recorded = new Set<string>();
  for (const page of pages) {
    const target = resolve(root, page);
    const rel = relative(root, target);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue;
    recorded.add(normalizeSeparators(rel));
  }
  const manifest = {
    version: SSG_OUTPUT_MANIFEST_VERSION,
    pages: Array.from(recorded).toSorted(),
    viewTransitionStyle,
    speculationHeaders: speculationHeaders || undefined,
  };
  writeBuildOutputFile(root, SSG_PAGE_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
}
