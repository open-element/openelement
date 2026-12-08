/**
 * The ONE first-error rule for the runtime's fan-out and teardown paths.
 *
 * Teardown and notification fan-outs must run EVERY action even when one
 * throws — a cleanup that throws cannot strand the resources behind it — but
 * only the FIRST failure is surfaced, so the original resource/range/listener
 * error is the one a caller sees instead of whatever later action happened to
 * throw while unwinding. The rule used to be hand-rolled at four sites
 * (`cleanup.ts`, `lifetime-scope.ts`'s phase walk, `shell-properties.ts`'s
 * change listeners and `shell-channels.ts`'s error handlers); this sink is the
 * one implementation they share.
 *
 * @module ./first-error.ts
 */

/** Run actions in order, remember the first failure and rethrow it AFTER the last. */
export class FirstErrorSink {
  #failed = false;
  #first: unknown;

  /** Whether any action has failed so far. */
  get failed(): boolean {
    return this.#failed;
  }

  /** Run one action; its failure is remembered only when it is the first. */
  run(action: () => void): void {
    try {
      action();
    } catch (error) {
      if (!this.#failed) {
        this.#failed = true;
        this.#first = error;
      }
    }
  }

  /** Rethrow the remembered first failure, if any (a no-op otherwise). */
  throwIfFailed(): void {
    if (this.#failed) throw this.#first;
  }
}

/** Run every action, then rethrow the first failure (list spelling of {@link FirstErrorSink}). */
export function runAllKeepingFirstError(actions: Iterable<() => void>): void {
  const sink = new FirstErrorSink();
  for (const action of actions) sink.run(action);
  sink.throwIfFailed();
}
