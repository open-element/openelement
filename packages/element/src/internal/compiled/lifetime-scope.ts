import { frameworkError, KernelErrorCode } from '@openelement/protocol/errors';

/**
 * The parent link the constructor already keeps, exposed as one module-internal
 * query for the M04 projection-lineage check (`runtime/lineage.ts`).
 *
 * The scope deliberately stays a scope: the class gains no ancestry method, no
 * graph walk and no public surface. The lineage check is the only reader, it
 * walks at most one insertion's owner depth, and no scope-creating path pays
 * for the feature beyond this one WeakMap entry.
 */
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
  #active = false;
  #disposed = false;
  #detachOwnedNodes = false;

  static {
    readParentScope = (scope) => scope.#parent;
  }

  constructor(parent?: LifetimeScope) {
    this.#parent = parent;
    if (parent) {
      if (parent.#disposed) {
        throw frameworkError(
          KernelErrorCode.DISPOSED,
          'cannot attach to a disposed LifetimeScope',
          { phase: 'csr' },
        );
      }
      (parent.#children ??= new Set()).add(this);
    }
  }

  child(): LifetimeScope {
    return new LifetimeScope(this);
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  get active(): boolean {
    return this.#active;
  }

  get signal(): AbortSignal {
    this.#controller ??= new AbortController();
    if (this.#disposed && !this.#controller.signal.aborted) this.#controller.abort();
    return this.#controller.signal;
  }

  connect(): void {
    if (this.#disposed) {
      throw frameworkError(KernelErrorCode.DISPOSED, 'cannot activate a disposed LifetimeScope', {
        phase: 'csr',
      });
    }
    this.#active = true;
  }

  add(cleanup: () => void): void {
    if (this.#disposed) {
      cleanup();
      return;
    }
    (this.#cleanups ??= []).push(cleanup);
  }

  addRangeCleanup(cleanup: () => void): void {
    if (this.#disposed) {
      if (this.#detachOwnedNodes) cleanup();
      return;
    }
    (this.#rangeCleanups ??= []).push(cleanup);
  }

  setTimeout(handler: TimerHandler, timeout?: number): number {
    const id = globalThis.setTimeout(handler, timeout);
    this.add(() => globalThis.clearTimeout(id));
    return id;
  }

  requestAnimationFrame(callback: FrameRequestCallback): number {
    const id = globalThis.requestAnimationFrame(callback);
    this.add(() => globalThis.cancelAnimationFrame(id));
    return id;
  }

  /**
   * Dispose once. A second call returns immediately, so `dispose(true)` does
   * not upgrade a scope already disposed with `dispose(false)`: the range
   * cleanups were dropped on the first call and are not run later. The flag
   * cascades only through children still in `#children`; a child that already
   * disposed itself has left that set and is not re-entered.
   */
  dispose(detachOwnedNodes = false): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#detachOwnedNodes = detachOwnedNodes;
    this.#active = false;
    let firstError: unknown;
    let hasError = false;

    if (this.#controller) {
      try {
        this.#controller.abort();
      } catch (error) {
        firstError = error;
        hasError = true;
      }
    }
    const children = this.#children;
    this.#children = null;
    if (children !== null) {
      for (const child of children) {
        try {
          child.dispose(detachOwnedNodes);
        } catch (error) {
          if (!hasError) {
            firstError = error;
            hasError = true;
          }
        }
      }
    }
    const cleanups = this.#cleanups;
    this.#cleanups = null;
    if (cleanups !== null) {
      for (let index = cleanups.length - 1; index >= 0; index -= 1) {
        try {
          cleanups[index]!();
        } catch (error) {
          if (!hasError) {
            firstError = error;
            hasError = true;
          }
        }
      }
    }
    const rangeCleanups = this.#rangeCleanups;
    this.#rangeCleanups = null;
    if (detachOwnedNodes && rangeCleanups !== null) {
      for (let index = rangeCleanups.length - 1; index >= 0; index -= 1) {
        try {
          rangeCleanups[index]!();
        } catch (error) {
          if (!hasError) {
            firstError = error;
            hasError = true;
          }
        }
      }
    }
    if (this.#parent) this.#parent.#children?.delete(this);
    if (hasError) throw firstError;
  }
}
