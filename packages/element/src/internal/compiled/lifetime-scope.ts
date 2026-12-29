import {
  frameworkError,
  KERNEL_DISPOSED_CODE,
  RUNTIME_MESSAGES_ENABLED as verbose,
} from '@openelement/protocol/errors';
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';

/** The lineage check reads the existing private parent link without adding a public method. */
let readParentScope!: (scope: LifetimeScope) => LifetimeScope | undefined;

/** The parent scope of `scope`, or `undefined` for a root scope. Internal. */
export function parentScopeOf(scope: LifetimeScope): LifetimeScope | undefined {
  return readParentScope(scope);
}

/** One tree-shaped browser lifetime owner for components, Parts and Blocks. */
export class LifetimeScope {
  #parent?: LifetimeScope;
  #children: Set<LifetimeScope> | null = null;
  #cleanups: Array<() => void> | null = null;
  #rangeCleanups: Array<() => void> | null = null;
  #controller?: AbortController;
  // Undefined while live, then the first disposal’s detach mode.
  #detachOwnedNodes?: boolean;

  static {
    readParentScope = (scope) => scope.#parent;
  }

  constructor(parent?: LifetimeScope) {
    this.#parent = parent;
    if (parent) {
      if (parent.#detachOwnedNodes !== undefined) {
        throw frameworkError(
          KERNEL_DISPOSED_CODE,
          verbose ? 'cannot attach to a disposed LifetimeScope' : KERNEL_DISPOSED_CODE,
          { phase: 'csr' },
        );
      }
      // A claim-recovery rehearsal propagates its isolation mark down the
      // rehearsal scope tree, so generated claim bodies can detect rehearsal
      // from their own scope parameter even when their parent expression is
      // absent.
      if ((parent as unknown as Record<string, unknown>)[CLAIM_REHEARSAL_PROPERTY] === true) {
        Object.defineProperty(this, CLAIM_REHEARSAL_PROPERTY, {
          configurable: true,
          enumerable: false,
          value: true,
        });
      }
      (parent.#children ??= new Set()).add(this);
    }
  }

  child(): LifetimeScope {
    return new LifetimeScope(this);
  }

  get disposed(): boolean {
    return this.#detachOwnedNodes !== undefined;
  }

  get signal(): AbortSignal {
    this.#controller ??= new AbortController();
    if (this.#detachOwnedNodes !== undefined && !this.#controller.signal.aborted)
      this.#controller.abort();
    return this.#controller.signal;
  }

  add(cleanup: () => void): void {
    if (this.#detachOwnedNodes !== undefined) {
      cleanup();
      return;
    }
    (this.#cleanups ??= []).push(cleanup);
  }

  addRangeCleanup(cleanup: () => void): void {
    if (this.#detachOwnedNodes !== undefined) {
      if (this.#detachOwnedNodes) cleanup();
      return;
    }
    (this.#rangeCleanups ??= []).push(cleanup);
  }

  /**
   * Dispose once. A second call returns immediately, so `dispose(true)` does
   * not upgrade a scope already disposed with `dispose(false)`: the range
   * cleanups were dropped on the first call and are not run later. The flag
   * cascades only through children still in `#children`; a child that already
   * disposed itself has left that set and is not re-entered.
   */
  dispose(detachOwnedNodes = false): void {
    if (this.#detachOwnedNodes !== undefined) return;
    this.#detachOwnedNodes = detachOwnedNodes;
    // Every phase runs before the first failure resurfaces; the abort,
    // children and cleanup phases all belong to ONE teardown.
    let failed = false;
    let firstFailure: unknown;
    const run = (action: () => void): void => {
      try {
        action();
      } catch (error) {
        if (!failed) {
          failed = true;
          firstFailure = error;
        }
      }
    };
    if (this.#controller) run(() => this.#controller!.abort());
    const children = this.#children;
    this.#children = null;
    if (children !== null) {
      for (const child of children) run(() => child.dispose(detachOwnedNodes));
    }
    // Once disposed, add() runs immediately. Neither stack can grow while draining.
    while (this.#cleanups?.length) run(this.#cleanups.pop()!);
    this.#cleanups = null;
    if (detachOwnedNodes) {
      while (this.#rangeCleanups?.length) run(this.#rangeCleanups.pop()!);
    }
    this.#rangeCleanups = null;
    if (this.#parent) this.#parent.#children?.delete(this);
    if (failed) throw firstFailure;
  }
}
