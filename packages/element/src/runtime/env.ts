/** Per-host execution environment exposed through the runtime stack. */
export interface RuntimeEnv {
  h: HTMLElement;
  i?: ElementInternals;
}

export let active: RuntimeEnv | undefined;

export const runInEnv = <T>(env: RuntimeEnv, fn: () => T): T => {
  const previous = active;
  active = env;
  try {
    return fn();
  } finally {
    active = previous;
  }
};
