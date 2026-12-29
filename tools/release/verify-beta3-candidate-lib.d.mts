export const CANDIDATE_PACKAGES: readonly ['element', 'router', 'create'];
export const NODE22_VERSION: string;
export const NODE22_PACKAGE: string;

export function readProductVersion(repoRoot: string): Promise<string>;
export function candidateTarballName(name: string, version: string): string;
export function candidateTarballs(candidateDir: string, version: string): string[];
export function node22NodeArgs(args: readonly string[]): string[];
export function node22ScriptsShell(scripts: readonly string[]): string;
export function node22ShellArgs(shell: string): string[];
export function readConsumerDependencySpecs(repoRoot: string): Promise<string[]>;
