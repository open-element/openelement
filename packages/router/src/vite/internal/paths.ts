/**
 * Shared output-path constants for the adapter build pipeline.
 *
 * Every default directory name ('dist', '.openElement') routes through these
 * constants — the pipeline carries no magic-string copies.
 */

/** Default build output directory name (relative to the app root). */
export const DEFAULT_OUT_DIR = 'dist';

/** Root-hosted Pages resources for external speculation rules. */
export const SPECULATION_FILES = ['speculation-rules.json', '_headers'] as const;
export const SPECULATION_HEADERS: string = `/*
  Speculation-Rules: "/${SPECULATION_FILES[0]}"
/${SPECULATION_FILES[0]}
  Content-Type: application/speculationrules+json
`;

/** Content-addressed stylesheet owned by the SSG view-transition postprocessor. */
export const SSG_VIEW_TRANSITION_STYLE_PREFIX = 'assets/open-view-transition-';
const SSG_VIEW_TRANSITION_STYLE_PATH = new RegExp(
  `^${SSG_VIEW_TRANSITION_STYLE_PREFIX}([a-f0-9]{12})\\.css$`,
);

export function ssgViewTransitionStyleHash(path: string): string | undefined {
  return SSG_VIEW_TRANSITION_STYLE_PATH.exec(path)?.[1];
}

/** The public deployment snapshot is a sibling of the build workspace. */
export function publicOutputDir(outDir: string): string {
  let end = outDir.length;
  while (end > 0 && (outDir[end - 1] === '/' || outDir[end - 1] === '\\')) end--;
  return `${outDir.slice(0, end)}-public`;
}

/** openElement metadata directory name (build artifacts). */
export const OPEN_ELEMENT_DIR = '.openElement';

/**
 * Chunk size warning limit (kB) for the generated bundles. The generated
 * virtual entries intentionally contain the whole route graph, so the
 * budget is explicit and shared by Phase 1 config, Phase 2 client build,
 * and the Phase 3 SSR bundle (#847).
 */
export const CHUNK_SIZE_WARNING_LIMIT_KB = 1500;

/** Default app directory names, filled in when options omit them (#847). */
export const DEFAULT_ROUTES_DIR = 'app/routes';
export const DEFAULT_ISLANDS_DIR = 'app/components';
