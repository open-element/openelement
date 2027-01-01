import process from 'node:process';
// Create and Router ship independently. Keep the small pre-dispatch guard
// local to each CLI so unsupported hosts need no package resolution.
export const MINIMUM_NODE_VERSION = '22.12.0';

/** Where a consumer reads how to install a supported Node line. */
export const NODE_FLOOR_DOCS_URL = 'https://openelement.org/start/getting-started';

/** The download page the install hint points at. */
const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';

function versionParts(version: string): readonly [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/** True when `actual` satisfies `minimum` (prerelease suffixes are ignored). */
export function versionAtLeast(actual: string, minimum: string): boolean {
  const actualParts = versionParts(actual);
  const minimumParts = versionParts(minimum);
  if (actualParts === null || minimumParts === null) return false;
  for (let index = 0; index < 3; index += 1) {
    const left = actualParts[index] ?? 0;
    const right = minimumParts[index] ?? 0;
    if (left !== right) return left > right;
  }
  return true;
}

export function nodeFloorProblem(version: string): string | null {
  if (versionAtLeast(version, MINIMUM_NODE_VERSION)) return null;
  return [
    `This CLI requires Node.js ${MINIMUM_NODE_VERSION} or newer, but this host reports ${version}.`,
    `Install Node.js ${MINIMUM_NODE_VERSION} or newer (${NODE_DOWNLOAD_URL}) and re-run the command.`,
    `Docs: ${NODE_FLOOR_DOCS_URL}`,
  ].join('\n');
}

// Check the supported host before dispatching the CLI.
export function enforceNodeFloor(): void {
  const problem = nodeFloorProblem(process.versions.node);
  if (problem === null) return;
  console.error(`[openelement] ${problem.replaceAll('\n', '\n[openelement] ')}`);
  process.exit(1);
}
