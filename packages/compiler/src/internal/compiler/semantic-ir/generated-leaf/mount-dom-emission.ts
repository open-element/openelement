/** Emit leaf text writes and client-only event/ref installation. */
import { type FunctionModelAttribute } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import { quoteGeneratedJavaScriptValue } from '../../semantic-core/codegen-literals.ts';
import { type EmitState } from './emission-state.ts';
import {
  push,
  nextName,
  pushParts,
  registerRefresh,
  isEntryRead,
  diag,
  originArgs,
} from './emission-text.ts';
import { INTERNAL_PREFIX, ERROR_REPORT_PROPERTY, ATTRIBUTE_PATTERN } from './emission-names.ts';
import { moduleUsesErrorBoundary } from './emission-features.ts';
import { ADMITTED_ATTRIBUTE_CHANNELS } from './attribute-channels.ts';

const EVENT_HANDLER_INVALID = 'OEIR_LEAF_EVENT_HANDLER_INVALID';

const REF_HANDLER_INVALID = 'OEIR_LEAF_REF_HANDLER_INVALID';

export function emitTextWrite(
  state: EmitState,
  targetVar: string,
  record: LoweredExpressionRecord,
  compare = false,
  value?: string,
): void {
  const read = value ?? { record };
  if (!compare) {
    pushParts(state, [
      `${targetVar}.nodeValue = ${state.helpers.use('displayValue')}((`,
      read,
      '));',
    ]);
    return;
  }
  // Evaluate and coerce once before reading the live node. An author edit can
  // differ from the previous render even when the expression returns the same value.
  const valueVar = `${INTERNAL_PREFIX}textValue`;
  pushParts(state, [`const ${valueVar} = ${state.helpers.use('displayValue')}((`, read, '));']);
  push(state, `if (${targetVar}.nodeValue !== ${valueVar}) ${targetVar}.nodeValue = ${valueVar};`);
}

/** The DOM event name for one authored `onX` attribute (`onClick` -> `click`). */
function clientOnlyEventName(attributeName: string): string | null {
  const name = attributeName.slice(2).toLowerCase();
  return name.length > 0 && /^[a-z][a-z0-9-]*$/.test(name) ? name : null;
}

// List entries refresh event handlers, but refs still require a detach/rebind contract.
export function clientOnlyAttributeAdmitted(
  state: EmitState,
  tag: string,
  attributeName: string,
  span: SourceSpan,
): boolean {
  const label = attributeName.startsWith('on') ? 'event' : 'ref';
  if (tag.includes('-')) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
      `the ${label} channel on custom-element host <${tag}> is outside the generated-leaf slice; ` +
        'bind it on an intrinsic element or in the host component',
      span,
    );
    return false;
  }
  if (state.listDepth > 0 && label === 'ref') {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
      'ref inside a list entry template is unsupported; bind it outside the entry',
      span,
    );
    return false;
  }
  return true;
}

/** Bind once per owned node. Entry updates replace the callable behind the listener. */
export function emitClientOnlyInstall(
  state: EmitState,
  elementVar: string,
  attribute: Extract<FunctionModelAttribute, { readonly kind: 'dynamic' }>,
  record: LoweredExpressionRecord,
  claimEntry: EmitState['claimEntry'] = null,
): void {
  const span = attribute.span;
  const handlerVar = nextName(state, attribute.channel === 'event' ? 'eventHandler' : 'refHandler');
  const refresh =
    attribute.channel === 'event' && state.listDepth > 0 ? nextName(state, 'refreshEvent') : null;
  // A callback may resume after another keyed update. Capture the mapper's
  // values for this render, while leaving signals and component state live.
  const names = refresh
    ? record.reads
        .filter((read) => isEntryRead(state, read))
        .map((read) => read.name)
        .join(', ')
    : '';
  const value = refresh ? nextName(state, 'nextHandler') : handlerVar;
  if (refresh) {
    push(state, `let ${handlerVar}; function ${refresh}() {`, span);
    state.indent++;
  }
  pushParts(
    state,
    [
      `const ${value} = ${names ? `((${names}) => ` : ''}(`,
      { record },
      `${attribute.accessor ?? ''})${names ? `)(${names})` : ''};`,
    ],
    span,
  );
  if (attribute.channel === 'event') {
    const arrow = record.inlineArrow && !attribute.accessor;
    if (!arrow)
      push(
        state,
        `if (typeof ${value} !== "function") throw ${state.helpers.use('leafRuntimeError')}(${quoteGeneratedJavaScriptValue(EVENT_HANDLER_INVALID)}, ${quoteGeneratedJavaScriptValue(`${attribute.name} handler is not callable`)}${originArgs(span, state)});`,
        span,
      );
    if (refresh) {
      push(state, `${handlerVar} = ${value};`);
      state.indent--;
      push(state, '}');
      if (claimEntry) claimEntry.refreshes.push(refresh);
      else registerRefresh(state, refresh);
    }
    const eventName = clientOnlyEventName(attribute.name);
    if (eventName === null) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
        `event attribute '${attribute.name}' does not name a DOM event`,
        span,
      );
      return;
    }
    const boundary = moduleUsesErrorBoundary(state);
    const listenerVar =
      arrow && !refresh && !boundary ? handlerVar : nextName(state, 'eventListener');
    // `16b-EB`: a module that registers an `onError` handler routes a throwing
    // listener through the executor's `guardUpdate` with the shell's sink, so an
    // author handler failure is reported instead of escaping as uncaught
    // platform dispatch. A module WITHOUT the intrinsic keeps the unwrapped
    // listener (the pre-existing contract: platform dispatch is not a
    // suppression point).
    let listener = `(event) => ${handlerVar}(event)`;
    if (boundary) {
      const report = `${state.hostVar}.${ERROR_REPORT_PROPERTY}`;
      listener =
        record.asyncEvent === true
          ? `(event) => { void ${handlerVar}(event).catch(${report}); }`
          : `${state.helpers.use('guardUpdate')}(${listener}, ${report})`;
    }
    const compactListen = state.emission.compactDom === true && arrow && !refresh && !boundary;
    const install = () => {
      if (refresh) push(state, `${refresh}();`);
      if (compactListen) {
        push(
          state,
          `${state.helpers.use('listen')}(${state.scopeVar}, ${elementVar}, ${quoteGeneratedJavaScriptValue(eventName)}, ${handlerVar});`,
          span,
        );
        return;
      }
      if (listenerVar !== handlerVar) push(state, `const ${listenerVar} = ${listener};`, span);
      push(
        state,
        `${elementVar}.addEventListener(${quoteGeneratedJavaScriptValue(eventName)}, ${listenerVar});`,
        span,
      );
      push(
        state,
        `${state.scopeVar}.add(() => ${elementVar}.removeEventListener(${quoteGeneratedJavaScriptValue(eventName)}, ${listenerVar}));`,
        span,
      );
    };
    // Claim declares the handler at entry scope, but evaluates it only after
    // structural verification and assignment of the matched client input.
    if (claimEntry) claimEntry.activate.push(install);
    else install();
    return;
  }
  push(
    state,
    `if (typeof ${handlerVar} !== "function") throw ${state.helpers.use('leafRuntimeError')}(${quoteGeneratedJavaScriptValue(REF_HANDLER_INVALID)}, ${quoteGeneratedJavaScriptValue(`${attribute.name} handler is not callable`)}${originArgs(span, state)});`,
    span,
  );
  const cleanupVar = nextName(state, 'refCleanup');
  push(state, `const ${cleanupVar} = ${handlerVar}(${elementVar});`, span);
  push(
    state,
    `${state.scopeVar}.add(() => { try { if (typeof ${cleanupVar} === "function") ${cleanupVar}(); } finally { ${handlerVar}(null); } });`,
    span,
  );
}

export function attributeAdmitted(
  state: EmitState,
  attribute: FunctionModelAttribute,
  span: SourceSpan,
): boolean {
  if (attribute.kind === 'static') {
    if (!ATTRIBUTE_PATTERN.test(attribute.name)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
        `attribute name '${attribute.name}' is invalid`,
        span,
      );
      return false;
    }
    return true;
  }
  if (!ADMITTED_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
      `attribute channel '${attribute.channel}' is outside the leaf slice (M05b/M06 owns it)`,
      span,
    );
    return false;
  }
  return true;
}
