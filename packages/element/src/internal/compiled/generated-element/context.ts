import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';
import { signal } from '../../signal/preact-engine.ts';
import {
  CompiledContextService,
  contextChannelFor,
  type ContextScopeChannel,
} from '../runtime/context.ts';
import type { GeneratedElementFeatureHooks } from './feature-hooks.ts';
import type { ElementState } from './shell-state.ts';

const connectedScopes = new WeakMap<HTMLElement, CompiledContextService>();
const waitingScopes = new WeakMap<HTMLElement, Set<CompiledContextService>>();

/** A lazy element-lifetime context anchor shared by its setup and recipe. */
export function createGeneratedElementContext(element: HTMLElement): {
  readonly scope: Pick<
    CompiledContextService,
    'connect' | 'disconnect' | 'dispose' | 'refreshProviders'
  >;
  readonly channel: ReturnType<typeof contextChannelFor>;
} {
  const waitingOn: HTMLElement[] = [];

  function clearWaiters(): void {
    for (const host of waitingOn) {
      const waiting = waitingScopes.get(host);
      waiting?.delete(scope);
      if (waiting?.size === 0) waitingScopes.delete(host);
    }
    waitingOn.length = 0;
  }

  function findParent(): CompiledContextService | null {
    clearWaiters();
    if (!element.isConnected) return null;
    let node: Node | null = element.parentNode;
    while (node !== null) {
      if (node instanceof HTMLElement) {
        const parent = connectedScopes.get(node);
        if (parent !== undefined) return parent;
        // An unupgraded custom host can insert a nearer scope later.
        if (node.localName.includes('-')) {
          let waiting = waitingScopes.get(node);
          if (waiting === undefined) waitingScopes.set(node, (waiting = new Set()));
          waiting.add(scope);
          waitingOn.push(node);
        }
      }
      node = node instanceof ShadowRoot ? node.host : node.parentNode;
    }
    return null;
  }

  const scope = new CompiledContextService(element, findParent, (connected) => {
    if (!connected) {
      clearWaiters();
      if (connectedScopes.get(element) === scope) connectedScopes.delete(element);
      return;
    }
    if (!element.isConnected) return;
    connectedScopes.set(element, scope);
    if (!waitingScopes.has(element)) return;
    // Give the generated host's synchronous mount a chance to complete or
    // roll back before subscribers below an already-connected DOM remap.
    queueMicrotask(() => {
      if (connectedScopes.get(element) !== scope) return;
      for (const waiting of [...(waitingScopes.get(element) ?? [])]) waiting.relinkParent();
    });
  });
  return { scope, channel: contextChannelFor(scope) };
}

type ContextInstance = ReturnType<typeof createGeneratedElementContext>;

interface ContextStateRecord {
  context: ContextInstance | null;
  channel: ContextScopeChannel | null;
}

const stateRecords = new WeakMap<ElementState, ContextStateRecord>();

function recordFor(state: ElementState): ContextStateRecord {
  let record = stateRecords.get(state);
  if (record === undefined) {
    record = { context: null, channel: null };
    stateRecords.set(state, record);
  }
  return record;
}

function inClaimRehearsal(state: ElementState): boolean {
  return (
    (state.instance as unknown as Record<string, unknown> | null)?.[CLAIM_REHEARSAL_PROPERTY] ===
    true
  );
}

function createRehearsalContextChannel(): ContextScopeChannel {
  const channel: ContextScopeChannel = {
    use: (token) => signal(token.defaultValue),
    provider: () => {},
    owner: () => channel,
  };
  return channel;
}

const REHEARSAL_CONTEXT_CHANNEL: ContextScopeChannel = createRehearsalContextChannel();

function contextChannelForState(state: ElementState, element: HTMLElement): ContextScopeChannel {
  const record = recordFor(state);
  if (record.channel !== null) return record.channel;
  const liveChannel = (): ContextScopeChannel => {
    const context = (record.context ??= createGeneratedElementContext(element));
    return context.channel;
  };
  const channel: ContextScopeChannel = {
    use: (token) =>
      inClaimRehearsal(state) ? REHEARSAL_CONTEXT_CHANNEL.use(token) : liveChannel().use(token),
    provider: (token, read) => {
      if (inClaimRehearsal(state)) return;
      liveChannel().provider(token, read);
    },
    owner: () => (inClaimRehearsal(state) ? REHEARSAL_CONTEXT_CHANNEL : liveChannel().owner()),
  };
  record.channel = channel;
  return channel;
}

const contextHooks = createGeneratedElementContext as unknown as GeneratedElementFeatureHooks;
contextHooks.attachHostChannels = (record, element, state) => {
  Object.defineProperty(record, '__oe_context', {
    get: () => contextChannelForState(state, element),
  });
};
contextHooks.connectState = (state) => {
  stateRecords.get(state)?.context?.scope.connect();
};
contextHooks.disconnectState = (state) => {
  stateRecords.get(state)?.context?.scope.disconnect();
};
contextHooks.disposeState = (state) => {
  const record = stateRecords.get(state);
  const context = record?.context ?? null;
  if (record !== undefined) record.context = null;
  context?.scope.dispose();
};
contextHooks.refreshState = (state) => {
  stateRecords.get(state)?.context?.scope.refreshProviders();
};
