import process from 'node:process';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';

export const CLI_HELP_OPTION = { type: 'boolean', short: 'h' } as const;
export const CLI_JSON_OPTION = { type: 'boolean' } as const;

export function parseCommandArgs<Options extends ParseArgsOptionsConfig>(
  argv: readonly string[],
  options: Options,
  allowPositionals: boolean,
): ReturnType<
  typeof parseArgs<{
    args: string[];
    options: Options;
    strict: true;
    allowPositionals: boolean;
  }>
> {
  return parseArgs({ args: [...argv], options, strict: true, allowPositionals });
}

export function reportCliUsageError(error: unknown, usage: string): void {
  console.error(
    `[openelement] ${error instanceof Error ? error.message : String(error)}\n\n${usage}`,
  );
  process.exitCode = 2;
}

export function failCliUsage(message: string, usage: string): void {
  console.error(`[openelement] ${message}\n\n${usage}`);
  process.exitCode = 2;
}

export function printCliHelp(usage: string): void {
  console.log(usage);
  process.exitCode = 0;
}
