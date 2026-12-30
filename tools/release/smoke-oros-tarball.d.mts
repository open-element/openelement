export interface SmokeOptions {
  orosTarball: string | null;
  elementTarball: string | null;
  help: boolean;
}

export function parseSmokeArgs(argv: readonly string[]): SmokeOptions;
export function missingElementDiagnosis(output: string): string | null;
export function verifyBuiltSite(app: string): Promise<void>;
export function main(
  argv: readonly string[],
  options?: { log?: (message: string) => void },
): Promise<void>;
