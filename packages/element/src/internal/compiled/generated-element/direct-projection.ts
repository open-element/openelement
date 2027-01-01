/** Shared compiler-generated projection helper for direct leaf drivers. */
import { RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { beginClaimNamespacePass, endClaimNamespacePass } from '../runtime/claim-pass.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import type { Projection } from '../runtime/recipe.ts';
import { removeNodes } from '../runtime/values.ts';
import {
  emptyProps,
  recoveryOptions,
  type DirectDriverOptions,
  type DirectLeafHost,
  type DirectShadowProjectionOptions,
  type Project,
} from './direct-common.ts';
import { prepareRecoveringRegion } from './driver-ownership.ts';

let nextDirectRegion = 1;

/**
 * Project one compiler-generated direct leaf without the generic recipe
 * envelope: the production direct graph already owns its definition/projection
 * site, so this keeps the region identity, cleanup ownership, claim namespace
 * pass and rollback semantics without pulling `recipe.ts`, lineage or the
 * runtime probes into the shared runtime chunk.
 */
export function projectOwnGeneratedLeaf(
  owner: LifetimeScope,
  _source: string | undefined,
  createNodes: (owner: LifetimeScope) => Node[],
  parent: Node,
  insert: boolean,
): Projection<Record<string, never>> {
  const scope = owner.child();
  let nodes: Node[];
  try {
    if (!insert && RUNTIME_MESSAGES_ENABLED) beginClaimNamespacePass();
    try {
      nodes = createNodes(scope);
    } finally {
      if (!insert && RUNTIME_MESSAGES_ENABLED) endClaimNamespacePass();
    }
  } catch (error) {
    try {
      scope.dispose(insert);
    } catch {
      // The construction error is what surfaces.
    }
    throw error;
  }
  scope.addRangeCleanup(() => removeNodes(nodes));
  if (insert) {
    try {
      for (const node of nodes) parent.insertBefore(node, null);
    } catch (error) {
      try {
        scope.dispose(true);
      } catch {
        // The insertion error is what surfaces.
      }
      throw error;
    }
  }
  let disposed = false;
  return Object.freeze({
    region: nextDirectRegion++,
    owner: scope,
    nodes,
    props: {} as Record<string, never>,
    dispose(detachOwnedNodes = false): void {
      if (disposed) return;
      disposed = true;
      scope.dispose(detachOwnedNodes);
    },
  });
}

export function rawProjection(
  options: DirectShadowProjectionOptions,
): Project<HTMLElement | ShadowRoot> {
  const { source, mount, claim } = options;
  return (state, owner, root, projection) => {
    const host = () => {
      const channels = options.propertySupport?.channels(projection.element);
      const props = channels?.props ?? emptyProps;
      return {
        retained: state.ownedNodes,
        bindings: state.bindings!,
        props,
        propDeps: channels === undefined ? [] : [channels.version],
        ...(channels === undefined
          ? {}
          : { propsChanged: channels.version, propDepsFor: channels.propDepsFor }),
        __oe_hostElement: projection.element,
        __oe_states: undefined,
      } satisfies DirectLeafHost;
    };
    const leafProjection = (
      projectionOwner: LifetimeScope,
      target: HTMLElement | ShadowRoot,
      insert: boolean,
    ) =>
      projectOwnGeneratedLeaf(
        projectionOwner,
        source,
        (scope) => {
          const current = host();
          return insert
            ? mount(scope, current.props, current)
            : claim(scope, current.props, current, target);
        },
        target,
        insert,
      ) as unknown as Projection<Record<string, unknown>>;
    // Route the direct leaf through the same recovery gate the full shell
    // class uses: an initial SSR claim mismatch gets local subtree repair /
    // host remount + telemetry instead of leaving half-claimed DOM. The
    // projection stays on `projectOwnGeneratedLeaf` (no recipe construction),
    // so the direct-only graph keeps its smaller closure.
    return prepareRecoveringRegion(
      state,
      owner,
      root,
      {
        canClaim: true,
        claim: (claimOwner, target) => leafProjection(claimOwner, target, false),
        mount: (mountOwner, target) => leafProjection(mountOwner, target, true),
      },
      {
        allowRecovery: projection.allowRecovery,
        instance: projection.instance,
        ...recoveryOptions(options as DirectDriverOptions),
      },
    );
  };
}
