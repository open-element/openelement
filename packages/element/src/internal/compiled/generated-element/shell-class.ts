/**
 * The generated-element class factory: one custom-element class per
 * descriptor, with the connect/claim projection, disconnect re-arm and explicit
 * teardown the runtime owns.
 *
 * Split out of `shell.ts` (Alpha18 bigpass-l2); every body below is the
 * original file's text, moved verbatim. The factory delegates the state
 * creation, the property runtime and the connection channels to their sibling
 * modules and keeps the class itself — this is the module the emitted module's
 * `createGeneratedElementClass` call reaches.
 */
import { RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { bindSignalWrites } from '../runtime/bindings.ts';
import { runAllKeepingFirstError } from '../first-error.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import { ssrPropertyOnlyNames } from '../server/host-attributes.ts';
import { removeNodes } from '../runtime/values.ts';
import {
  deferGeneratedDisconnect,
  finishGeneratedConnection,
  forgetMountOnlyRegion,
  observeGeneratedRegion,
  prepareGeneratedRegion,
  releaseIgnoringErrors,
  replayFirstGeneratedConnection,
} from './driver-ownership.ts';
import { descriptorError } from './descriptor-contract.ts';
import { normalizeRowlessDescriptor } from './descriptor-core.ts';
import type { GeneratedElementDescriptor } from './descriptor-contract.ts';
import { claimRecoveryLoader, featureHook, runFeatureHooks } from './feature-hooks.ts';
import type { GeneratedElementFeatureHooks } from './feature-hooks.ts';
import { createState, type PropertyRuntime } from './shell-properties.ts';
import {
  hostFor,
  snapshotProps,
  ensureInstance,
  lightRootFor,
  rootFor,
  runErrorHandlers,
  NO_LIVE_SCOPE_SIGNAL,
} from './shell-channels.ts';
import { stateOf, states, type ElementState } from './shell-state.ts';
import type {
  GeneratedElement,
  GeneratedElementConstructor,
  GeneratedElementFeatures,
} from './shell-state.ts';
import { lightSsrProducerWithoutRows } from './shell-light-ssr.ts';

// Router defines this only in its production document client build; SSR, tests,
// and dev keep the light-root `__ssr` static attached.
declare const OE_DOCUMENT_CLIENT_BUILD: boolean | undefined;

/** The compiler supplies the features its emitted module needs. */
export function createGeneratedElementClassWithFeatures<P extends object = Record<string, unknown>>(
  descriptor: GeneratedElementDescriptor<P>,
  features: GeneratedElementFeatures,
): GeneratedElementConstructor {
  return buildGeneratedElementClass(descriptor, features, rootFor);
}

/** Document client bundles can omit shadow discovery for known light hosts. */
export function createGeneratedLightElementClassWithFeatures<
  P extends object = Record<string, unknown>,
>(
  descriptor: GeneratedElementDescriptor<P>,
  features: GeneratedElementFeatures,
): GeneratedElementConstructor {
  return buildGeneratedElementClass(descriptor, features, lightRootFor);
}

function buildGeneratedElementClass<P extends object>(
  descriptor: GeneratedElementDescriptor<P>,
  features: GeneratedElementFeatures,
  resolveRoot: typeof rootFor,
): GeneratedElementConstructor {
  const Form = features.form;
  const formFeature = Form as unknown as GeneratedElementFeatureHooks | undefined;
  const properties = features.properties as PropertyRuntime | undefined;
  const normalize = properties?.normalize ?? normalizeRowlessDescriptor;
  const normalized = normalize(descriptor as GeneratedElementDescriptor);
  const formMapping =
    formFeature?.normalizeForm?.(descriptor as GeneratedElementDescriptor, normalized.properties) ??
    null;
  if (verbose && Form === undefined) {
    const candidate = descriptor as { formAssociated?: unknown };
    if (candidate.formAssociated !== undefined) {
      descriptorError('formAssociated requires the form-enabled class factory');
    }
  }
  const internals = features.internals as unknown as
    | { attach(element: HTMLElement, state: ElementState): ElementInternals }
    | undefined;
  if (verbose && formMapping !== null && internals === undefined) {
    descriptorError('form support requires the internals feature');
  }
  const styles = features.styles;
  const ShellBase: typeof HTMLElement =
    styles?.base ??
    (typeof HTMLElement === 'undefined'
      ? (class {} as unknown as typeof HTMLElement)
      : HTMLElement);
  const serverMetadata =
    typeof OE_DOCUMENT_CLIENT_BUILD === 'undefined' || OE_DOCUMENT_CLIENT_BUILD !== true;
  const observedAttributes: string[] = [];
  let propertyOnlyNames: Set<string> | undefined;
  for (const { attribute, name } of normalized.properties) {
    if (attribute !== null) observedAttributes.push(attribute);
    else if (serverMetadata) {
      (propertyOnlyNames ??= new Set()).add(name);
    }
  }

  class GeneratedElementShell extends ShellBase implements GeneratedElement {
    constructor() {
      super();
      const state = createState(normalized, features, properties);
      states.set(this, state);
      if (formMapping !== null && Form !== undefined) {
        state.form = new Form(this, formMapping, {
          getInternals: () => {
            if (internals === undefined) {
              descriptorError(verbose && 'form support requires the internals feature');
            }
            return internals.attach(this, state);
          },
          getValidationRoot: () => (state.rootKind === 'light' ? null : state.root),
          readProperty: (name) => state.tracked.read(name),
          writeValue: (next) => {
            const property = formMapping.value;
            if (property === null) return;
            properties?.writeFormValue(this, state, property, next);
          },
        });
      }
      // No attribute or child inspection here (custom-element conformance).
      // Parser-created markup is seeded by the platform's observed-attribute
      // replay, which runs attributeChangedCallback before connectedCallback.
    }

    connectedCallback(): void {
      const state = stateOf(this);
      if (state.projection !== null || state.connecting) return;
      // The projected-region guard needs no connection resources and runs
      // before the shell or a recipe can observe this cross-owner claim.
      if (typeof this.hasAttribute === 'function') {
        isExpandedLightRootHost(this);
      }
      // Join the document-theme broadcast before any paint decision: the shared
      // component sheet carries `:root, :host` light defaults, and its dark
      // overrides key off `[data-theme]` on the host. Without the mirror a
      // generated shadow root would pin the light tokens in either theme.
      styles?.connectTheme(this);
      // The one-shot ElementInternals record must exist before closed-root
      // discovery; attach it before any property reconciliation so a form value
      // write during reconciliation can publish immediately. A coded failure
      // leaves no projection/DOM write.
      state.form?.attach();
      // Must precede createRecipe: the recipe reads host.props on creation.
      properties?.reconcile(this, state);
      // D-18c / M11-3 (extended 2026-11-23, ADR-0181 A5 amendment): restore the
      // rows only the server's JSON seed carries — the non-primitive rows, and
      // now the property-only primitives too. This runs BEFORE the recipe so
      // setup reads the same values the server rendered with (a row supplied at
      // SSR time would otherwise fall back to its declared default on the
      // client, silently wiping the server content of a page root).
      //
      // DELIBERATE PLACEMENT (C-10): this call sits OUTSIDE the `16b-EB` try
      // below, so a malformed/unknown seed throws before the boundary and its
      // rollback exist. That is the decision, not an oversight:
      //   - nothing is mounted yet (no recipe, projection or connection scope;
      //     the try's rollback can only release resources created inside it),
      //     so there is no half-applied element to roll back;
      //   - the boundary's handler list is the INSTANCE's, populated when the
      //     compiled setup runs inside the try — a first connect has no author
      //     `onError` to attribute this to, and a seed the descriptor cannot
      //     explain is a defect in the delivered markup/program contract, not
      //     element work a handler could repair or retry;
      //   - the seed is consumed once, so a claim that got past this point does
      //     not re-enter the decision on reconnect.
      // The failure therefore stays fail-closed and loud (an uncaught error
      // carrying `OEIR_SHELL_PROP_SEED_MISMATCH`), the same pre-try input-
      // validation posture as pre-upgrade reconciliation above.
      properties?.applySeed(this, state);
      state.seedOverrides = null;
      state.connecting = true;
      // A retained instance is what makes reconnect a re-arm rather than a
      // re-setup. It is resolved inside the try so a root failure allocates no
      // instance; a failed FIRST connect is rolled back below, while a failed
      // RECONNECT keeps the retained instance (a claim failure must not destroy
      // surviving setup state).
      const hadInstance = state.instance !== null;
      let connection: LifetimeScope | null = null;
      let projected: ReturnType<typeof prepareGeneratedRegion>['projection'] = null;
      const previousRenderedProps = state.renderedProps;
      let retainedProps = previousRenderedProps;
      let asyncRecovery = false;

      const invalidateRenderedProps = (): void => {
        if (previousRenderedProps !== null && state.connection === connection) {
          const changedProps = normalized.properties
            .filter(({ name }) => !Object.is(previousRenderedProps[name], state.tracked.read(name)))
            .map(({ name }) => name);
          state.tracked.invalidate(changedProps);
        }
      };

      const commitProjection = (): void => {
        if (normalized.properties.length > 0) {
          // Capture delivered updates after the projection's subscriptions.
          bindSignalWrites(connection!, state.tracked.version, 'generated host props', () => {
            if (state.connection === connection) state.renderedProps = snapshotProps(state);
          });
          state.renderedProps = retainedProps ?? snapshotProps(state);
        }
        state.connection = connection;
        state.projection = projected;
        state.ownedNodes = projected!.nodes;
        // On a fresh mount the native email opt-in cannot exist before the
        // projection. Revalidate now, before replay can submit the form.
        state.form?.revalidateAfterProjection(!hadInstance && !state.rootCreatedByShell);
        // Pre-hydration replay at the SAME point the class facade does it: after
        // the region exists and its handlers are installed. A click that landed
        // before an idle generated island hydrated was captured by the
        // document-level capture the generated entry installs; replaying here is
        // what makes it reach the live tree exactly once. The chained hook IS the
        // registry's own function object, so this is one implementation, not a
        // second one.
        //
        // FIRST activation only (`!hadInstance`), which is the class facade's
        // own `!activation.resumed` rule. A reconnect disproves nothing about
        // timing, so it must not replay: it re-arms listeners over DOM that is
        // already live, and this element's own generated activation may have won
        // the race against the entry's element-runtime load, in which case the
        // reconnect IS the registry's first replay pass — a click already handled
        // by the live handler is then delivered a second time (measured: a 422
        // morph's moved island incremented one extra time). A first connect is
        // the only pass whose capture bucket is still undelivered.
        replayFirstGeneratedConnection(this, hadInstance);
      };

      const rollback = (error: unknown): void => {
        const detach = forgetMountOnlyRegion(state, projected);
        if (detach) state.renderedProps = null;
        state.connection = null;
        state.projection = null;
        // `16b-EB` connect/claim capture point. The ROLLBACK below is the
        // pre-existing one and runs identically whether or not a boundary is
        // registered: the failed attempt's listeners, subscriptions and child
        // scopes are released, the instance pass is aborted, and a failed FIRST
        // connect destroys its instance. Only the LAST step changes — with a
        // registered handler the error is reported instead of escaping.
        //
        // The handler list is SNAPSHOT here, before the rollback clears it (a
        // failed first connect destroys its instance, and the list dies with
        // it). The env's signal is the connection scope's own signal, captured
        // before disposal: by the time the handler runs the connection is gone,
        // so `signal.aborted === true` is the honest answer, and a reconnect
        // gets a fresh scope and a fresh signal.
        const capturedHandlers = [...state.errorHandlers];
        const capturedSignal = connection?.signal ?? NO_LIVE_SCOPE_SIGNAL;
        // A failed mount/claim aborted the root instance pass (LC-2): evict
        // exactly the entries created in this attempt and keep every
        // pre-existing retained entry (with its previous structural index) for
        // a retry. This runs before any release/disposal below; a disposal that
        // follows must not observe an open pass. Cleanup errors are dropped —
        // the original connect/claim error is what surfaces.
        if (state.instance !== null) features.ledger?.abortInstancePass(state.instance);
        // Keep any ownership recorded by an earlier successful mount/claim: a
        // failed re-claim borrowed no new DOM and must not adopt the host's
        // children. The recipe/projection rolled back its own child scope.
        const release: Array<() => void> = [
          // A failed attempt must not leave a client-only island's sheets
          // adopted on a root whose connect never completed: the retry
          // re-adopts through the same element-lifetime scope.
          () => state.styleScope?.disconnect(),
          // Release the failed connection's providers and bridges. A reconnect
          // keeps its setup intents; a failed first activation discards them too.
          () => runFeatureHooks(state, 'disconnectState'),
          () => {
            if (detach) projected?.dispose(true);
          },
          () => connection?.dispose(false),
        ];
        if (!hadInstance && state.instance !== null) {
          // Setup was created by THIS connect and never became the retained
          // instance: dispose it in detach mode (a failed setup attaches no
          // region) and clear the record so the next connect re-runs setup on a
          // NEW instance. The cleanup chain is inner-first and its errors never
          // replace the original connect/claim error.
          const instance = state.instance;
          state.instance = null;
          state.bindings = null;
          state.propertyChangeCallbacks.length = 0;
          state.errorHandlers.length = 0;
          // Failed-first-connect rollback (LC-2): release every retained child
          // bookkeeping entry and plain-dispose its retained scope BEFORE the
          // instance is destroyed. The ledger is not a GC contract, and the
          // owner-teardown release must run while the owner is still live (a
          // cleanup observing `instance.disposed` sees false). Its errors never
          // replace the original connect/claim error.
          release.push(() => features.ledger?.releaseRetainedChildren(instance));
          release.push(() => instance.dispose(true));
        }
        if (!hadInstance) release.push(() => runFeatureHooks(state, 'disposeState'));
        releaseIgnoringErrors(release);
        // No handler: the pre-`16b-EB` rethrow, unchanged. With a handler the
        // boundary owns the error. A handler that itself throws REPLACES the
        // original — its error is what escapes, and it is thrown from here after
        // the rollback completed, so the element is still in its defined state.
        if (capturedHandlers.length > 0) {
          runErrorHandlers(this, state, capturedSignal, error, capturedHandlers);
          return;
        }
        throw error;
      };

      const failAsync = (error: unknown): void => {
        try {
          rollback(error);
        } catch (uncaught) {
          // An asynchronous recovery failure has no synchronous caller to
          // rethrow into; surface it as an uncaught error, never silently.
          queueMicrotask(() => {
            throw uncaught;
          });
        }
      };

      try {
        const parent = resolveRoot(this, state);
        // 2026-11-20 client style adoption: a client-only island's shadow root
        // comes into existence only now, so this is the first moment its
        // declared sheets have a target. The scope is element-lifetime and
        // idempotent; the catch below releases it on a failed connect and
        // `disconnectedCallback` removes a shadow root's adoption.
        if (styles !== undefined && state.styleScope !== null) {
          styles.adopt(
            state.styleScope,
            parent,
            this.constructor,
            state.descriptor.styles,
            state.rootKind === 'light' || state.rootCreatedByShell,
          );
        }
        // Publish the reconciled initial value/validity/state once the root (and
        // the shared internals record used by closed discovery) is resolved.
        state.form?.syncAll();
        // Observe the first-connect DOM once, then keep the fact on the state.
        // A shell-created root starts empty (mount); an adopted root may carry
        // SSR/DSD content (claim); a light host's children are its generated
        // region. A shadow parent's light children are slotted content, so
        // they are never inspected here.
        observeGeneratedRegion(
          state,
          parent,
          state.rootKind === 'light' || !state.rootCreatedByShell,
        );
        const instance = ensureInstance(state, this);
        // The connection scope is created per successful connect and disposed
        // plain on disconnect; the instance above is retained across it.
        connection = instance.child();
        // `16b-CTX`: the context owner tree joins the connection before the
        // recipe is created, so the mount/claim body's consumers resolve against
        // an already-connected scope. The compiled setup has ALREADY run (above)
        // and registered this element's providers and consumer declarations —
        // `connect()` publishes those intents and bridges the consumers, which is
        // exactly the engine's own "registration then connect" order. A
        // descriptor that never touches the channel never created a scope.
        runFeatureHooks(state, 'connectState');
        // Re-arm against the props that produced the retained DOM. The setup
        // instance and the platform accessors continue to read live props.
        const claimProps = retainedProps === null ? undefined : Object.create(null);
        if (claimProps !== undefined) {
          for (const { name } of normalized.properties) {
            Object.defineProperty(claimProps, name, {
              enumerable: true,
              get: () => (retainedProps === null ? state.tracked.props[name] : retainedProps[name]),
            });
          }
        }
        const recipe = normalized.createRecipe(connection, hostFor(state, this, claimProps));
        const syncRecovery = featureHook(state, 'recoverClaim');
        const loadRecovery = syncRecovery === undefined ? claimRecoveryLoader(state) : undefined;
        // Reconnect claims retained regions and mounts after an owned range
        // was detached. The decision uses region ownership, so foreign nodes
        // can remain in the root after a detach.
        const outcome = prepareGeneratedRegion(state, connection, recipe, parent, {
          allowRecovery: !hadInstance,
          instance,
          ledger: features.ledger,
          ...(syncRecovery === undefined ? {} : { recover: syncRecovery }),
          ...(loadRecovery === undefined ? {} : { loadRecover: loadRecovery }),
        });
        if (outcome.recovery === null) {
          projected = outcome.projection;
        } else if (syncRecovery !== undefined) {
          projected = outcome.recovery.complete(syncRecovery);
        } else if (loadRecovery !== undefined) {
          // Production client path: the recovery implementation is a lazy
          // chunk. The normal path above never reaches this branch, so that
          // chunk is fetched only after an actual recoverable mismatch.
          asyncRecovery = true;
          const ticket = outcome.recovery;
          const finishAsync = (): void => {
            retainedProps = null;
            finishGeneratedConnection(this, state, hadInstance, GeneratedElementShell.prototype);
            invalidateRenderedProps();
          };
          void loadRecovery().then(
            (recover) => {
              try {
                projected = ticket.complete(recover);
                commitProjection();
              } catch (error) {
                failAsync(error);
              } finally {
                finishAsync();
              }
            },
            (error) => {
              failAsync(error);
              finishAsync();
            },
          );
          return;
        } else {
          throw outcome.recovery.error;
        }
        commitProjection();
      } catch (error) {
        rollback(error);
        return;
      } finally {
        if (!asyncRecovery) {
          retainedProps = null;
          // Activation decision — success OR failure, the class facade's rule: this
          // element's captured records never outlive its decision. Records owned by
          // still-pending islands stay in the shared pool for their own upgrade.
          finishGeneratedConnection(this, state, hadInstance, GeneratedElementShell.prototype);
        }
      }
      invalidateRenderedProps();
    }

    disconnectedCallback(): void {
      const state = stateOf(this);
      styles?.disconnectTheme(this);
      if (deferGeneratedDisconnect(state)) return;
      const projection = state.projection;
      const connection = state.connection;
      const detach = forgetMountOnlyRegion(state, projection);
      state.projection = null;
      state.connection = null;
      // A recipe with a claim body can re-arm the retained DOM. A mount-only
      // projection detaches its owned range so the next connect can remount
      // against live props. Either path retains the element's setup scope.
      if (detach) state.renderedProps = null;
      // `16b-CTX`: disconnect the context scope with the connection. Providers
      // unpublish and consumer bridges unsubscribe exactly once, so a
      // disconnected element neither answers nor observes. The scope and its
      // intents survive for the reconnect.
      runAllKeepingFirstError([
        // 2026-11-20: a disconnected generated host keeps its DOM (LC-0), and a
        // client-only island's shadow root keeps its sheets the same way — the
        // scope removes them here and the reconnect adopts them again, so no
        // second copy accumulates.
        () => state.styleScope?.disconnect(),
        () => runFeatureHooks(state, 'disconnectState'),
        () => projection?.dispose(detach),
        () => connection?.dispose(false),
      ]);
    }

    attributeChangedCallback(
      name: string,
      _oldValue: string | null,
      newValue: string | null,
    ): void {
      const state = stateOf(this);
      properties?.applyAttribute(this, state, name, newValue);
    }

    /** Explicit teardown; internal escape hatch, not author API. */
    dispose(detachOwnedNodes = true): void {
      const state = stateOf(this);
      const projection = state.projection;
      const connection = state.connection;
      const instance = state.instance;
      const owned = state.ownedNodes;
      const hadOwnedRegion = projection !== null || owned !== null;
      state.projection = null;
      state.connection = null;
      state.instance = null;
      state.bindings = null;
      state.ownedNodes = null;
      state.renderedProps = null;
      // The instance is being destroyed: drop its change listeners before any
      // teardown cleanup runs, so none can observe a dying owner.
      state.propertyChangeCallbacks.length = 0;
      // `16b-EB`: the boundary dies with its owner. A teardown cleanup that
      // throws after this point is NOT routed to a handler whose element is
      // being destroyed — it surfaces through the existing first-error rule,
      // exactly as before this channel existed.
      state.errorHandlers.length = 0;

      if (!detachOwnedNodes) {
        // Plain disposal releases the ownership record with the projection and
        // destroys the retained instance in plain mode: setup cleanups run, but
        // range cleanups are dropped, so it does not leave a retained range
        // behind for a later dispose(true) to "upgrade" into a detach. The
        // region fact is kept, so reconnect can claim the DOM when the recipe
        // has a claim body.
        // `releaseRetainedChildren` (LC-2) runs after the pre-existing steps and
        // before the instance is destroyed: `runAllKeepingFirstError` surfaces
        // the FIRST error, so a projection/connection teardown error still wins,
        // while a release error wins only over a later `instance.dispose` error.
        runAllKeepingFirstError([
          // The client-only island's style owner dies with the element: a later
          // connect after `dispose` re-runs setup and re-arms adoption from the
          // descriptor's sheets.
          () => state.styleScope?.disconnect(),
          () => projection?.dispose(false),
          () => connection?.dispose(false),
          () => {
            if (instance !== null) features.ledger?.releaseRetainedChildren(instance);
          },
          () => instance?.dispose(false),
          // `16b-CTX`: the context scope dies with the instance. Disposing it
          // drops the owner tree, the provider records and the consumer
          // bridges; a later connect creates a NEW scope, which is what
          // "dispose is not disconnect" means for context too.
          () => runFeatureHooks(state, 'disposeState'),
        ]);
        return;
      }

      // Only a teardown that actually released an owned region makes the next
      // connect mount. A dispose(true) before any projection/claim (for example
      // on a not-yet-connected DSD host) removes nothing, so the borrowed SSR
      // content is still there and the next connect must still claim it.
      if (hadOwnedRegion) state.regionState = 'absent';
      runAllKeepingFirstError([
        () => state.styleScope?.disconnect(),
        () => projection?.dispose(true),
        () => runFeatureHooks(state, 'disposeState'),
        // The projection's range cleanup normally removes the region; remove
        // the recorded owned range explicitly as well so a throwing cleanup
        // cannot leave it behind. This is still only the owned range: never
        // `childNodes` (host-appended / foreign / never-mounted DOM stays).
        () => {
          if (owned !== null) removeNodes(owned);
        },
        () => connection?.dispose(false),
        // LC-2 owner teardown: release every retained child instance
        // (bookkeeping + plain-disposed retained scopes) BEFORE the instance
        // scope is destroyed, so no entry/record outlives the owner and the
        // release runs while the owner is still live. First-error precedence is
        // the `runAllKeepingFirstError` order above: earlier teardown errors
        // win, a release error wins only over `instance.dispose`.
        () => {
          if (instance !== null) features.ledger?.releaseRetainedChildren(instance);
        },
        // Detach mode matches the owned-range handling above: the instance
        // itself owns setup resources, and only explicit detach teardown asks
        // its range cleanups to run (LIFO; first error surfaces after every
        // cleanup was attempted).
        () => instance?.dispose(true),
      ]);
    }
  }

  Object.defineProperty(GeneratedElementShell, 'observedAttributes', {
    configurable: true,
    value: Object.freeze(observedAttributes),
  });
  // `renderToString(constructor)` needs the descriptor's authoritative tag to
  // serialize a generated light root. The class name is compiler-minted and
  // cannot stand in for the registered custom-element name.
  Object.defineProperty(GeneratedElementShell, '__oeTag', {
    configurable: false,
    enumerable: false,
    value: descriptor.tag,
  });

  if (normalized.delegatesFocus) {
    // The class lane's emitted static carries this platform fact; a generated
    // class exposes the same static so consumers (and the accessibility suite)
    // read the focus-delegation decision off the constructor.
    Object.defineProperty(GeneratedElementShell, 'delegatesFocus', {
      configurable: true,
      value: true,
    });
  }

  if (formMapping !== null) {
    // The form feature installs the platform static and lifecycle hooks.
    formFeature?.installClass?.(GeneratedElementShell, formMapping);
  }

  if (serverMetadata && propertyOnlyNames !== undefined) {
    ssrPropertyOnlyNames.set(GeneratedElementShell, propertyOnlyNames);
  }

  properties?.install(GeneratedElementShell.prototype, normalized.properties);

  if (serverMetadata && normalized.ssrProducer !== undefined) {
    const seededLightSsr =
      properties === undefined
        ? lightSsrProducerWithoutRows(normalized.ssrProducer)
        : properties.lightSsr(normalized, normalized.ssrProducer);
    if (seededLightSsr !== undefined) {
      // The light-root SSR producer rides the class the serializer already
      // resolves (`customElements.get(tag)`), so `renderToString` needs no second
      // lookup table and an unregistered light host still fails closed.
      Object.defineProperty(GeneratedElementShell, '__ssr', {
        configurable: true,
        enumerable: false,
        writable: false,
        // The compiler-emitted producer takes `(props, host)` — a light root's
        // content is a function of its declared rows, exactly like a shadow
        // root's template. The SHADOW lane gets its props from the `<Name>__ssrHost`
        // wrapper, which seeds them from the host attribute pairs. A light root has
        // no wrapper (`ssrHostExport` is null by design), so the caller of the
        // class static is the only place left to seed — and it used to call the
        // producer with NO arguments, which meant EVERY light-root component with
        // a declared row threw on `props.x` while a rowless one worked. Do the
        // seeding HERE, inside the class static, so both light call sites (root and
        // nested) get it without each having to know the mechanism.
        value: seededLightSsr,
      });
    }
  }

  return GeneratedElementShell as GeneratedElementConstructor;
}
