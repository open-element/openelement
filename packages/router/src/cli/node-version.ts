import process from 'node:process';
// Create and Router ship independently. Keep the small pre-dispatch guard
// local to each CLI so unsupported hosts need no package resolution.
export const MINIMUM_NODE_VERSION = '22.12.0';

/** Where a consumer reads how to install a supported Node line. */
export const NODE_FLOOR_DOCS_URL = 'https://openelement.org/start/getting-started';

/** The download page the install hint points at. */
const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';

export function nodeFloorProblem(version: string): string | null {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (match) {
    const floor = MINIMUM_NODE_VERSION.split('.').map(Number);
    const host = match.slice(1).map((part) => Number(part ?? 0));
    const difference = floor.findIndex((part, i) => part !== host[i]);
    if (difference === -1 || host[difference]! > floor[difference]!) return null;
  }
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
