/** Emit leaf text writes and client-only event/ref installation. */
import { type FunctionModelAttribute } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import { quoteGeneratedJavaScriptValue } from '../../semantic-core/codegen-literals.ts';
import {
  type EmitState,
  push,
  INTERNAL_PREFIX,
  nextName,
  pushParts,
  diag,
  originArgs,
  moduleUsesErrorBoundary,
  ERROR_REPORT_PROPERTY,
  ATTRIBUTE_PATTERN,
  ADMITTED_ATTRIBUTE_CHANNELS,
} from './emission.ts';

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

/**
 * Placement gate for the two client-only channels. Refused:
 *
 * - custom-element hosts (`<x-y>`): this slice admits the INTRINSIC DOM
 *   handler/ref channel; a host's event/ref contract belongs to its owner.
 * - list entry templates: a keyed entry update re-binds the mapper parameter
 *   without re-running the mount, so an installed listener/ref would keep the
 *   first entry's values over reused DOM. The M06b2c per-entry update hook owns
 *   that shape.
 */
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
  if (state.listDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
      `the ${label} channel inside a list entry template needs the per-entry update hook ` +
        '(M06b2c); keep the handler outside the list entry',
      span,
    );
    return false;
  }
  return true;
}

/**
 * Install one client-only attachment on an already-created element.
 *
 * - event: evaluate the handler record once (attach-time, matching the class
 *   path's handler Part), validate it is callable, then add one listener that
 *   calls it with the native event. No wrapper/try-catch: a throwing handler is
 *   platform dispatch, not a suppression point. The mount/claim scope owns the
 *   removal, so a throwing later installation step (or a throwing claim) runs
 *   this cleanup through the standard owner rollback while borrowed DOM stays.
 * - ref: evaluate the handler record once, validate callable, call it with the
 *   element and queue the class-path detach: call the returned unsubscribe (if
 *   it is a function) and then call the handler with `null`, even when the
 *   cleanup throws (`finally`).
 */
export function emitClientOnlyInstall(
  state: EmitState,
  elementVar: string,
  attribute: Extract<FunctionModelAttribute, { readonly kind: 'dynamic' }>,
  record: LoweredExpressionRecord,
): void {
  const span = attribute.span;
  const handlerVar = nextName(state, attribute.channel === 'event' ? 'eventHandler' : 'refHandler');
  pushParts(state, [`const ${handlerVar} = (`, { record }, `${attribute.accessor ?? ''});`], span);
  if (attribute.channel === 'event') {
    push(
      state,
      `if (typeof ${handlerVar} !== "function") throw ${state.helpers.use('leafRuntimeError')}(${quoteGeneratedJavaScriptValue(EVENT_HANDLER_INVALID)}, ${quoteGeneratedJavaScriptValue(`${attribute.name} handler is not callable`)}${originArgs(span)});`,
      span,
    );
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
    const listenerVar = nextName(state, 'eventListener');
    // `16b-EB`: a module that registers an `onError` handler routes a throwing
    // listener through the executor's `guardUpdate` with the shell's sink, so an
    // author handler failure is reported instead of escaping as uncaught
    // platform dispatch. A module WITHOUT the intrinsic keeps the unwrapped
    // listener (the pre-existing contract: platform dispatch is not a
    // suppression point).
    let listener = `(event) => ${handlerVar}(event)`;
    if (moduleUsesErrorBoundary(state)) {
      const report = `${state.hostVar}.${ERROR_REPORT_PROPERTY}`;
      listener =
        record.asyncEvent === true
          ? `(event) => { void ${handlerVar}(event).catch(${report}); }`
          : `${state.helpers.use('guardUpdate')}(${listener}, ${report})`;
    }
    push(state, `const ${listenerVar} = ${listener};`, span);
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
    return;
  }
  push(
    state,
    `if (typeof ${handlerVar} !== "function") throw ${state.helpers.use('leafRuntimeError')}(${quoteGeneratedJavaScriptValue(REF_HANDLER_INVALID)}, ${quoteGeneratedJavaScriptValue(`${attribute.name} handler is not callable`)}${originArgs(span)});`,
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
