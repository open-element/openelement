import {
  frameworkError,
  KERNEL_DISPOSED_CODE,
  RUNTIME_MESSAGES_ENABLED as verbose,
} from '@openelement/protocol/errors';
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';

/** The parent scope of `scope`, or `undefined` for a root scope. Internal. */
export function parentScopeOf<T extends ScopeCore>(scope: T): T | undefined {
  return scope.parent as T | undefined;
}

/**
 * The tree-shaped browser lifetime owner used by generated leaves and direct
 * drivers. Signal delivery (AbortController) is layered on by `LifetimeScope`
 * and the `scopeSignal` helper so property-free islands never carry it.
 */
export class ScopeCore {
  parent?: ScopeCore;
  #children: Set<ScopeCore> | null = null;
  #cleanups: (() => void)[] | null = null;
  #ranges: (() => void)[] | null = null;
  /** Lazily attached by the signal extension; aborted first on dispose. */
  s?: AbortController;
  #detach?: boolean;

  constructor(parent?: ScopeCore) {
    if (parent === undefined) return;
    if (parent.#detach !== undefined) {
      throw frameworkError(
        KERNEL_DISPOSED_CODE,
        verbose ? 'cannot attach to a disposed LifetimeScope' : KERNEL_DISPOSED_CODE,
        { phase: 'csr' },
      );
    }
    if ((parent as unknown as Record<string, unknown>)[CLAIM_REHEARSAL_PROPERTY] === true) {
      (this as unknown as Record<string, unknown>)[CLAIM_REHEARSAL_PROPERTY] = true;
    }
    (parent.#children ??= new Set()).add(this);
    this.parent = parent;
  }

  child(): this {
    return new (this.constructor as new (parent?: ScopeCore) => this)(this);
  }

  get disposed(): boolean {
    return this.#detach !== undefined;
  }

  add(cleanup: () => void): void {
    if (this.#detach !== undefined) cleanup();
    else (this.#cleanups ??= []).push(cleanup);
  }

  addRangeCleanup(cleanup: () => void): void {
    if (this.#detach !== undefined) {
      if (this.#detach) cleanup();
    } else {
      (this.#ranges ??= []).push(cleanup);
    }
  }

  dispose(detachOwnedNodes = false): void {
    if (this.#detach !== undefined) return;
    this.#detach = detachOwnedNodes;
    const errors: unknown[] = [];
    const run = (action: () => void): void => {
      try {
        action();
      } catch (error) {
        errors.push(error);
      }
    };
    if (this.s) run(() => this.s!.abort());
    const children = this.#children;
    this.#children = null;
    if (children !== null) for (const child of children) run(() => child.dispose(detachOwnedNodes));
    while (this.#cleanups?.length) run(this.#cleanups.pop()!);
    this.#cleanups = null;
    if (detachOwnedNodes) while (this.#ranges?.length) run(this.#ranges.pop()!);
    this.#ranges = null;
    const parent = this.parent;
    if (parent !== undefined) parent.#children?.delete(this);
    if (errors.length > 0) throw errors[0];
  }
}
