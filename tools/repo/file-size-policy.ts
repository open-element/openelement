/** Shared by the file-size checker and its Markdown report. */
export const THRESHOLDS: Readonly<Record<FileCategory, number>> = {
  source: 600,
  test: 1000,
  docs: 500,
};

export type FileCategory = 'source' | 'test' | 'docs';

/** Code extensions the source/test ceilings apply to. */
const CODE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** The two shared test-naming spellings: vitest files and the browser suite. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

export const GENERATED = {
  'www/app/data/_generated-': 'Site data emitted by www generate tasks',
  'packages/element/__wtr__/generated/': 'Compiled browser conformance fixtures',
} as const;

const generatedPrefixes = Object.keys(GENERATED);

export function countLines(text: string): number {
  if (text.length === 0) return 0;
  let newlines = 0;
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) newlines++;
  }
  return text.endsWith('\n') ? newlines : newlines + 1;
}

function isTestPath(path: string): boolean {
  if (TEST_FILE.test(path)) return true;
  const segments = path.split('/');
  return segments[0] === 'tests' || segments.includes('__tests__');
}

function isSourcePath(path: string): boolean {
  if (/^packages\/[^/]+\/src\//.test(path)) return true;
  return path.startsWith('apps/') || path.startsWith('tools/') || path.startsWith('www/tools/');
}

/**
 * The category a repository path falls under, or undefined when the policy
 * does not cover it. Category order is deliberate: docs first (a docs page is
 * never code), then the test spellings (a test under `tools/` gets the test
 * ceiling, not the source one), then the source roots.
 */
export function classifyPath(path: string): FileCategory | undefined {
  if (path.startsWith('docs/') && path.endsWith('.md')) return 'docs';
  if (generatedPrefixes.some((prefix) => path.startsWith(prefix))) return undefined;
  if (!CODE_EXTENSION.test(path)) return undefined;
  if (isTestPath(path)) return 'test';
  if (isSourcePath(path)) return 'source';
  return undefined;
}
