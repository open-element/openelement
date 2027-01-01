import { ScopeCore, parentScopeOf } from './scope-core.ts';

/** One tree-shaped browser lifetime owner for components, Parts and Blocks. */
export class LifetimeScope extends ScopeCore {
  get signal(): AbortSignal {
    const controller = (this.s ??= new AbortController());
    if (this.disposed && !controller.signal.aborted) controller.abort();
    return controller.signal;
  }
}

export { parentScopeOf };
