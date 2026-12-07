import type { EmitState } from './emission-state.ts';
import { push } from './emission.ts';

/**
 * The ledger entry and exit for one retained child instance. Both the claim and
 * the mount site emitted these two statements from byte-identical templates; a
 * drift between the copies would make the claim path retain or release
 * differently from the mount path, so the pair has one owner here.
 */
export function retainChildInstanceStatement(
  state: EmitState,
  instanceVar: string,
  siteKey: string,
  setupCall: string,
  span: Parameters<typeof push>[2],
): void {
  push(
    state,
    `const ${instanceVar} = ${state.helpers.use('retainChildInstance')}(${state.hostVar}.instance, ${siteKey}, ${state.scopeVar}, ${setupCall});`,
    span,
  );
}

/**
 * Emitted without a span: this is the second cleanup inside a catch block that
 * already carries the original construction error span, and a second span here
 * would move the reported location.
 */
export function releaseChildInstanceStatement(
  state: EmitState,
  siteKey: string,
  failureVar: string,
): void {
  push(
    state,
    `try { ${state.helpers.use('releaseChildInstance')}(${state.hostVar}.instance, ${siteKey}); } catch (failure) { ${failureVar} ??= failure; }`,
  );
}
