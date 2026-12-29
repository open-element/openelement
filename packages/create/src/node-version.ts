// Create and Router ship independently. Keep the small pre-dispatch guard
// local to each CLI so unsupported hosts need no package resolution.
export const MINIMUM_NODE_VERSION = '22.12.0';

/**
 * The Oros template installs `@openelement/oros`, whose own engine floor is
 * `>=22.18` (its transitive `cosmiconfig` dependency requires `^22.18 || >=24`).
 * Create itself still supports Node 22.12 for the framework templates, so the
 * Oros floor is checked only after the template is selected.
 */
export const OROS_MINIMUM_NODE_VERSION = '22.18.0';

/** Where a consumer reads how to install a supported Node line. */
export const NODE_FLOOR_DOCS_URL = 'https://openelement.org/start/getting-started';

/** The download page the install hint points at. */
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

/** The floor for one selected template, or null when the general CLI floor covers it. */
export function templateNodeFloorProblem(template: string, version: string): string | null {
  return template === 'oros'
    ? floorProblem(version, OROS_MINIMUM_NODE_VERSION, 'The oros template')
    : null;
}
