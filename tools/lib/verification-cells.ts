/**
 * Verification-cell framework shared by the packed-consumer harness and the
 * TypeScript 7 shadow gate (audit S4-10).
 *
 * A cell is one named verification step that prints its own PASS/FAIL line so
 * a support matrix can be filled from the log. A failed prerequisite blocks
 * its dependents instead of running them against a broken setup, and a cell's
 * failure is captured and reported, never allowed to abort the surrounding
 * session. The oracle is INJECTED, never module state: each
 * `createVerificationCells()` instance owns its outcome map, so two runs in
 * one process (or a test importing the framework) cannot see each other's
 * cells.
 */

export interface VerificationCellOutcome {
  readonly ok: boolean;
  readonly detail: string;
}

export interface VerificationCellOptions {
  /** Error text for a thrown cell. Defaults to `Error#message`, else `String`. */
  readonly formatError?: (error: unknown) => string;
  /** One-line reporter for PASS/FAIL lines. Defaults to `console.log`. */
  readonly log?: (line: string) => void;
  /** Multi-line detail reporter for failures. Defaults to `console.error`. */
  readonly errorLog?: (line: string) => void;
}

export interface VerificationCells {
  /** Every recorded cell, keyed by the caller's cell name. */
  readonly outcomes: ReadonlyMap<string, VerificationCellOutcome>;
  /**
   * Run one cell. `prerequisites` are cell names in this instance's
   * namespace; a prerequisite whose recorded outcome is missing or not ok
   * blocks the cell (recorded as a `blocked: <name> failed` failure). The
   * function may be synchronous or asynchronous; a non-empty detail is
   * printed with the PASS/FAIL line.
   */
  run(
    name: string,
    prerequisites: readonly string[],
    fn: () => Promise<string | undefined> | string | undefined,
  ): Promise<void>;
  /** The recorded failures in insertion order. */
  failures(): Array<readonly [string, VerificationCellOutcome]>;
}

function defaultFormatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shortDetail(detail: string): string {
  return detail.split('\n')[0]!.slice(0, 240);
}

export function createVerificationCells(options: VerificationCellOptions = {}): VerificationCells {
  const formatError = options.formatError ?? defaultFormatError;
  const log = options.log ?? ((line: string) => console.log(line));
  const errorLog = options.errorLog ?? ((line: string) => console.error(line));
  const outcomes = new Map<string, VerificationCellOutcome>();

  const record = (name: string, outcome: VerificationCellOutcome): void => {
    outcomes.set(name, outcome);
    const short = shortDetail(outcome.detail);
    log(`${outcome.ok ? 'PASS' : 'FAIL'} ${name}${short ? ` — ${short}` : ''}`);
    if (!outcome.ok && outcome.detail.includes('\n')) errorLog(outcome.detail);
  };

  return {
    outcomes,
    async run(name, prerequisites, fn) {
      const blocker = prerequisites.find((name) => !outcomes.get(name)?.ok);
      if (blocker !== undefined) {
        record(name, { ok: false, detail: `blocked: ${blocker} failed` });
        return;
      }
      try {
        record(name, { ok: true, detail: (await fn()) ?? '' });
      } catch (error) {
        record(name, { ok: false, detail: formatError(error) });
      }
    },
    failures() {
      return [...outcomes.entries()].filter(([, outcome]) => !outcome.ok);
    },
  };
}

/** Attempt one probe without aborting the surrounding session. */
export async function attemptCell(
  fn: () => Promise<string | undefined>,
): Promise<VerificationCellOutcome> {
  try {
    return { ok: true, detail: (await fn()) ?? '' };
  } catch (error: unknown) {
    return { ok: false, detail: defaultFormatError(error) };
  }
}
