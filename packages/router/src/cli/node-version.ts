// Router keeps the small pre-dispatch guard local so unsupported hosts need
// no package resolution before the floor check.
export const MINIMUM_NODE_VERSION = '22.12.0';

/** Where a consumer reads how to install a supported Node line. */
export const NODE_FLOOR_DOCS_URL = 'https://openelement.org/start/getting-started';

const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';

function floorProblem(version: string, minimum: string, subject: string): string | null {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (match) {
    const floor = minimum.split('.').map(Number);
    const host = match.slice(1).map((part) => Number(part ?? 0));
    const difference = floor.findIndex((part, i) => part !== host[i]);
    if (difference === -1 || host[difference]! > floor[difference]!) return null;
  }
  return [
    `${subject} requires Node.js ${minimum} or newer, but this host reports ${version}.`,
    `Install Node.js ${minimum} or newer (${NODE_DOWNLOAD_URL}) and re-run the command.`,
    `Docs: ${NODE_FLOOR_DOCS_URL}`,
  ].join('\n');
}

export function nodeFloorProblem(version: string): string | null {
  return floorProblem(version, MINIMUM_NODE_VERSION, 'This CLI');
}
