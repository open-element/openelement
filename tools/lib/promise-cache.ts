/**
 * One-slot memo for a task whose result is a promise.
 *
 * The first caller starts the task; every caller while it is in flight shares
 * the same promise, and a fulfilled result stays cached for the process. A
 * REJECTED attempt is never cached: the slot is cleared before the rejection
 * is re-thrown, so the next caller retries the task instead of inheriting the
 * first failure forever. (A module-level `let cached = load()` that stores the
 * rejected promise bricks a lazily imported dependency after one transient
 * failure — audit S4-11.)
 */
export function createPromiseCache<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return () => {
    if (cached === undefined) {
      cached = load().catch((error: unknown) => {
        // Clear BEFORE re-throwing: an async caller that handles the rejection
        // and calls again must see a fresh attempt.
        cached = undefined;
        throw error;
      });
    }
    return cached;
  };
}
