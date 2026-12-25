/**
 * `--mode=start|preview` argument parsing for `src/cli/start.ts`, using
 * Node's native `node:util` `parseArgs`.
 */

import { parseArgs } from 'node:util';
import { authoringError, ServeErrorCode } from './error-codes.ts';

export type ServeMode = 'start' | 'preview';

/**
 * Splits `--mode=start|preview` (or `--mode start|preview`) and `--debug` off
 * the CLI args, forwarding every other token verbatim in `rest`.
 */
export function extractServeMode(argv: string[]): {
  mode: ServeMode;
  rest: string[];
  debug: boolean;
} {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      strict: false,
      allowPositionals: true,
      tokens: true,
      options: {
        mode: { type: 'string' },
        debug: { type: 'boolean' },
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
      throw authoringError(
        ServeErrorCode.MODE,
        '[openElement start] --mode requires a value: start or preview.',
      );
    }
    throw error;
  }

  let mode: ServeMode = 'start';
  let debug = false;
  const rest: string[] = [];

  for (const token of parsed.tokens ?? []) {
    if (token.kind === 'option') {
      if (token.name === 'mode') {
        if (typeof token.value !== 'string' || token.value === '') {
          throw authoringError(
            ServeErrorCode.MODE,
            '[openElement start] --mode requires a value: start or preview.',
          );
        }
        mode = parseMode(token.value);
        continue;
      }
      if (token.name === 'debug') {
        debug = true;
        continue;
      }
      if (token.inlineValue) {
        rest.push(`${token.rawName}=${token.value ?? ''}`);
      } else {
        rest.push(token.rawName);
        if (typeof token.value === 'string') rest.push(token.value);
      }
    } else if (token.kind === 'positional') {
      rest.push(token.value);
    } else if (token.kind === 'option-terminator') {
      rest.push('--');
    }
  }

  return { mode, rest, debug };
}

function parseMode(value: string): ServeMode {
  if (value === 'start' || value === 'preview') return value;
  throw authoringError(
    ServeErrorCode.MODE,
    `[openElement start] unknown --mode "${value}"; expected start or preview.`,
  );
}
