import type { ScopeCore } from '../scope-core.ts';

/** Lazily materialise a scope's AbortSignal (direct-client env hooks). */
export function scopeSignal(scope: ScopeCore): AbortSignal {
  const controller = (scope.s ??= new AbortController());
  if (scope.disposed && !controller.signal.aborted) controller.abort();
  return controller.signal;
}
