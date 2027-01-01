import { describe, expect, expectTypeOf, test, vi } from 'vitest';
import type { JSX } from '../src/jsx-runtime.ts';
import {
  attachContextProvider,
  batch,
  computed,
  createContext,
  defineElement,
  effect,
  emit,
  errorCodes,
  formatError,
  onConnect,
  onDispose,
  onError,
  onPropertyChange,
  OpenElementError,
  provideContext,
  ref,
  reportError,
  setErrorTelemetryHook,
  signal,
  trustedHtml,
  untrack,
  useContext,
  useHost,
  type Context,
  type DefineElementOptions,
  type DefinedElementComponent,
  type EmitOptions,
  type ElementPropertyOption,
  type ErrorTelemetryHook,
  type LifecycleEnv,
  type ReadonlySignal,
  type RenderError,
  type RootMode,
  type RuntimeErrorEvent,
  type Signal,
  type TrustedHtml,
  type WritableSignal,
} from '../src/index.ts';
import { escapeAttr, escapeHtml, renderToString, wrapInDocument } from '../src/html.ts';
import {
  FacadeErrorCode,
  AuthoringErrorCode,
  ClaimErrorCode,
  ErrorCode,
  RuntimeErrorCode,
} from '@openelement/protocol/errors';
import { isTrustedHtmlValue, trustedHtmlValue } from '../src/internal/core/security.ts';
import {
  reportRuntimeErrorEvent,
  resetErrorTelemetryHookForTests,
} from '../src/internal/core/errors.ts';
import {
  consumeContext,
  CONTEXT_REQUEST_EVENT,
  releaseConsumedContext,
} from '../src/internal/core/signal-context.ts';
import { TestDocument, type TestElement } from './compiled-runtime/test-dom.ts';

function asElement(node: TestElement): HTMLElement {
  return node as unknown as HTMLElement;
}

function contextListenerCount(node: TestElement): number {
  return node.listeners.get(CONTEXT_REQUEST_EVENT)?.size ?? 0;
}

describe('Beta 3 public API surface (spec 05)', () => {
  test('./html exposes renderToString, wrapInDocument, escapeHtml and escapeAttr', () => {
    expectTypeOf(renderToString).toBeFunction();
    expectTypeOf(wrapInDocument).toBeFunction();
    expectTypeOf(escapeHtml).toBeFunction();
    expectTypeOf(escapeAttr).toBeFunction();
    expect(escapeHtml('<script>alert(1)</script>')).not.toContain('<script>');
    expect(escapeAttr('" onclick="x')).not.toContain('" onclick');
    const doc = wrapInDocument('<main>ok</main>');
    expect(doc).toContain('<main>ok</main>');
    expect(doc.toLowerCase()).toContain('<!doctype html>');
  });

  test('defineElement options, brand and generic signature match spec 05 and fail closed with a coded error', () => {
    expectTypeOf<RootMode>().toEqualTypeOf<'light' | 'shadow' | 'closed'>();
    expectTypeOf<ElementPropertyOption>().toEqualTypeOf<{
      attribute?: string | false;
      reflect?: boolean;
    }>();
    type Props = { label: string; count: number };
    expectTypeOf<DefineElementOptions<Props>>().toEqualTypeOf<{
      tag?: string;
      root?: RootMode;
      formAssociated?: boolean;
      island?: boolean;
      props?: Partial<Record<keyof Props, ElementPropertyOption>>;
    }>();
    // Spec 05: `DefineElementOptions` carries a default generic parameter, so
    // the bare type is usable without an explicit props type.
    expectTypeOf<DefineElementOptions>().toEqualTypeOf<{
      tag?: string;
      root?: RootMode;
      formAssociated?: boolean;
      island?: boolean;
      props?: Partial<Record<string, ElementPropertyOption>>;
    }>();
    // Spec 05: the public return type is `DefinedElementComponent`, branded by
    // the readable `__oeDefinedElement` phantom property.
    expectTypeOf<DefinedElementComponent<Props>>().toMatchTypeOf<
      ((props: Props) => JSX.Element) & { readonly __oeDefinedElement: symbol }
    >();
    type Brand = DefinedElementComponent<Props>['__oeDefinedElement'];
    expectTypeOf<Brand>().toMatchTypeOf<symbol>();
    const signatureCheck: <P extends Record<string, unknown>>(
      component: (props: P) => JSX.Element,
      options: DefineElementOptions<P>,
    ) => DefinedElementComponent<P> = defineElement;
    expect(signatureCheck).toBe(defineElement);

    let thrown: unknown;
    try {
      defineElement(() => null as unknown as JSX.Element, {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OpenElementError);
    expect((thrown as OpenElementError).code).toBe(FacadeErrorCode.JSX_OUTSIDE_COMPILER);
    expect((thrown as OpenElementError).code).toMatch(/^OE_/);
  });

  test('Element root exposes only the clean author API', async () => {
    const root = await import('../src/index.ts');
    expect(Object.keys(root).sort()).toEqual([
      'OpenElementError',
      'attachContextProvider',
      'batch',
      'computed',
      'createContext',
      'defineElement',
      'effect',
      'emit',
      'errorCodes',
      'formatError',
      'onConnect',
      'onDispose',
      'onError',
      'onPropertyChange',
      'provideContext',
      'ref',
      'reportError',
      'setErrorTelemetryHook',
      'signal',
      'trustedHtml',
      'untrack',
      'useContext',
      'useFormInternals',
      'useHost',
    ]);
    for (const removed of [
      'HYDRATION_STRATEGIES',
      'StyleSheet',
      'StyleSheetLike',
      'consumeContext',
      'releaseConsumedContext',
      'createLogger',
      'warnOnce',
      'DANGEROUS_KEYS',
      'isSafeAttributeName',
      'isValidTagName',
      'assertValidTagName',
      'deepGetElementById',
      'ensurePreHydrationClickCapture',
      '__setRequestTimeStyleSheetUrls',
      'renderToString',
      'wrapInDocument',
      'escapeHtml',
      'escapeAttr',
      'documentStreamParts',
      'createDocumentStyleResources',
      'SsrRenderError',
    ]) {
      expect(removed in root, removed).toBe(false);
    }
    // Internal-only helpers remain reachable through their documented
    // internal subpaths rather than the author root.
    const logger = await import('@openelement/element/internal/logger');
    const security = await import('@openelement/element/internal/security');
    const styleSheet = await import('@openelement/element/internal/style-sheet');
    expect(typeof logger.createLogger).toBe('function');
    expect(typeof security.isSafeAttributeName).toBe('function');
    expect(typeof security.unsafeUrlSchemeAttribute).toBe('function');
    expect(typeof styleSheet.StyleSheet).toBe('function');
  });

  test('signal, computed, effect, batch and untrack match signatures, return values and behavior', () => {
    const s = signal(1);
    expectTypeOf(s).toEqualTypeOf<WritableSignal<number>>();
    expectTypeOf<Signal<number>>().toEqualTypeOf<WritableSignal<number> | ReadonlySignal<number>>();
    const c = computed(() => s.value * 2);
    expectTypeOf(c).toEqualTypeOf<ReadonlySignal<number>>();
    expectTypeOf(c).toMatchTypeOf<{
      readonly value: number;
      subscribe(fn: (value: number) => void): () => void;
    }>();
    expectTypeOf(effect).toEqualTypeOf<(fn: () => void | (() => void)) => () => void>();

    const batchType: <T>(fn: () => T) => T = batch;
    const untrackType: <T>(fn: () => T) => T = untrack;
    expect(batchType(() => 'batch-return')).toBe('batch-return');
    expect(untrackType(() => ({ ok: true }))).toEqual({ ok: true });

    const aux = signal(10);
    let runs = 0;
    let trackedSeen = -1;
    let untrackedSeen = -1;
    const stop = effect(() => {
      runs += 1;
      trackedSeen = s.value;
      untrackedSeen = untrack(() => aux.value * 10);
    });
    expect(runs).toBe(1);
    expect(trackedSeen).toBe(1);
    expect(untrackedSeen).toBe(100);

    aux.value = 2;
    aux.value = 3;
    expect(runs).toBe(1);

    const returned = batch(() => {
      s.value = 2;
      s.value = 3;
      return 'batched';
    });
    expect(returned).toBe('batched');
    expect(runs).toBe(2);
    expect(trackedSeen).toBe(3);
    expect(untrackedSeen).toBe(30);
    expect(c.value).toBe(6);

    s.value = 4;
    expect(runs).toBe(3);
    batch(() => {
      s.value = 5;
      s.value = 6;
    });
    expect(runs).toBe(4);
    expect(trackedSeen).toBe(6);
    expect(c.value).toBe(12);
    stop();
    s.value = 7;
    expect(runs).toBe(4);
  });

  test('lifecycle env and callback/ref/useHost types match spec 05', () => {
    expectTypeOf<LifecycleEnv>().toEqualTypeOf<{
      readonly host: HTMLElement;
      readonly signal: AbortSignal;
      readonly states: CustomStateSet;
    }>();
    const onConnectCheck: (cb: (env: LifecycleEnv) => void | (() => void)) => void = onConnect;
    const onDisposeCheck: (cb: (env: LifecycleEnv) => void) => void = onDispose;
    const onErrorCheck: (cb: (env: LifecycleEnv & { readonly error: unknown }) => void) => void =
      onError;
    const onPropertyChangeCheck: (
      cb: (env: LifecycleEnv & { readonly name: string; readonly value: unknown }) => void,
    ) => void = onPropertyChange;
    const useHostCheck: () => HTMLElement = useHost;
    expectTypeOf<EmitOptions>().toEqualTypeOf<{
      readonly bubbles?: boolean;
      readonly composed?: boolean;
      readonly cancelable?: boolean;
    }>();
    const emitCheck: <T = undefined>(name: string, detail?: T, options?: EmitOptions) => boolean =
      emit;
    expect(emitCheck).toBe(emit);
    const refCheck: <T extends Element = Element>(
      cb?: (el: T | null) => void | (() => void),
    ) => ((el: Element | null) => void) & { readonly current: T | null } = ref;
    expect(
      [
        onConnectCheck,
        onDisposeCheck,
        onErrorCheck,
        onPropertyChangeCheck,
        useHostCheck,
        emitCheck,
        refCheck,
      ].every((value) => typeof value === 'function'),
    ).toBe(true);
    let emitError: unknown;
    try {
      emit('seat-change', { count: 2 });
    } catch (error) {
      emitError = error;
    }
    expect(emitError).toBeInstanceOf(OpenElementError);
    expect((emitError as OpenElementError).code).toBe(FacadeErrorCode.JSX_OUTSIDE_COMPILER);
    expect((emitError as OpenElementError).message).toContain('emit(...)');
  });

  test('Context signatures, provider replacement/idempotency and cross-copy symbol identity', () => {
    const createCheck: <T>(key: symbol, defaultValue: T) => Context<T> = createContext;
    const provideIntrinsicCheck: <T>(context: Context<T>, read: () => T) => void = provideContext;
    const useIntrinsicCheck: <T>(context: Context<T>) => ReadonlySignal<T> = useContext;
    const attachCheck: <T>(host: HTMLElement, context: Context<T>, value: T) => () => void =
      attachContextProvider;
    expect(
      [createCheck, provideIntrinsicCheck, useIntrinsicCheck, attachCheck].every(
        (value) => typeof value === 'function',
      ),
    ).toBe(true);

    const intrinsicContext = createContext(Symbol('intrinsic'), 'd');
    expect(() => provideContext(intrinsicContext, () => 'x')).toThrow(OpenElementError);
    expect(() => useContext(intrinsicContext)).toThrowError(
      expect.objectContaining({ code: FacadeErrorCode.JSX_OUTSIDE_COMPILER }),
    );

    const document = new TestDocument();
    const key = Symbol('theme');
    const providerContext = createContext(key, 'light');
    const copyContext = createContext(key, 'fallback-copy');
    expect(providerContext).not.toBe(copyContext);
    expect(providerContext.key).toBe(copyContext.key);

    const host = document.createElement('x-provider');
    const child = document.createElement('x-child');
    const childTwo = document.createElement('x-child-two');
    host.appendChild(child);
    host.appendChild(childTwo);
    const hostEl = asElement(host);

    const disposeFirst = attachContextProvider(hostEl, providerContext, 'first');
    expect(contextListenerCount(host)).toBe(1);
    const consumed = consumeContext(copyContext, asElement(child));
    expect(consumed.value).toBe('first');

    const disposeSecond = attachContextProvider(hostEl, copyContext, 'second');
    expect(contextListenerCount(host)).toBe(1);
    expect(consumed.value).toBe('second');

    disposeFirst();
    disposeFirst();
    expect(contextListenerCount(host)).toBe(1);
    const afterStaleDispose = consumeContext(providerContext, asElement(childTwo));
    expect(afterStaleDispose.value).toBe('second');

    disposeSecond();
    disposeSecond();
    expect(contextListenerCount(host)).toBe(0);
    releaseConsumedContext(consumed);
    releaseConsumedContext(afterStaleDispose);
  });

  test('trustedHtml keeps runtime object identity and rejects JSON round-trip and plain objects', () => {
    expectTypeOf(trustedHtml).toEqualTypeOf<(html: string) => TrustedHtml>();
    expectTypeOf<keyof TrustedHtml>().toEqualTypeOf<'__trustedHtml' | 'html'>();
    expectTypeOf<TrustedHtml>().toMatchTypeOf<{ readonly html: string }>();

    const trusted = trustedHtml('<strong>safe</strong>');
    expect(trusted.html).toBe('<strong>safe</strong>');
    expect(isTrustedHtmlValue(trusted)).toBe(true);
    expect(trustedHtmlValue(trusted)).toBe('<strong>safe</strong>');

    const plain = { html: '<strong>safe</strong>' };
    expect(isTrustedHtmlValue(plain)).toBe(false);
    expect(() => trustedHtmlValue(plain)).toThrowError(
      expect.objectContaining({ code: AuthoringErrorCode.UNTRUSTED_HTML_SINK }),
    );

    const roundTripped: unknown = JSON.parse(JSON.stringify(trusted));
    expect(roundTripped).toEqual({ html: '<strong>safe</strong>' });
    expect(isTrustedHtmlValue(roundTripped)).toBe(false);
    expect(() => trustedHtmlValue(roundTripped)).toThrowError(
      expect.objectContaining({ code: AuthoringErrorCode.UNTRUSTED_HTML_SINK }),
    );
  });

  test('RuntimeErrorEvent and setErrorTelemetryHook match spec 05', () => {
    expectTypeOf<RuntimeErrorEvent['phase']>().toEqualTypeOf<
      'ssr' | 'claim' | 'mount' | 'update' | 'navigation'
    >();
    expectTypeOf<RuntimeErrorEvent>().toEqualTypeOf<{
      readonly code: string;
      readonly phase: 'ssr' | 'claim' | 'mount' | 'update' | 'navigation';
      readonly message: string;
      readonly cause?: unknown;
      readonly recoverable: boolean;
    }>();
    const signatureCheck: (hook: (error: RuntimeErrorEvent) => void) => () => void =
      setErrorTelemetryHook;
    expect(signatureCheck).toBe(setErrorTelemetryHook);
    expectTypeOf<ErrorTelemetryHook>().toEqualTypeOf<(error: OpenElementError) => void>();
    expect(formatError(new Error('boom'))).toContain('boom');
    expectTypeOf<RenderError>().toMatchTypeOf<OpenElementError>();

    resetErrorTelemetryHookForTests();
    const seen: RuntimeErrorEvent[] = [];
    try {
      const unsubscribe = setErrorTelemetryHook((error) => {
        const phase: RuntimeErrorEvent['phase'] = error.phase;
        seen.push({ ...error, phase });
      });
      expectTypeOf(unsubscribe).toEqualTypeOf<() => void>();
      reportError(
        new OpenElementError('ssr failed', {
          code: RuntimeErrorCode.LIST_VALUE_NOT_ARRAY,
          phase: 'ssr',
          recoverable: true,
        }),
      );
      expect(seen).toHaveLength(1);
      expect(seen[0]!.code).toBe(RuntimeErrorCode.LIST_VALUE_NOT_ARRAY);
      expect(seen[0]!.recoverable).toBe(true);
      unsubscribe();
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        reportError(new OpenElementError('after unsubscribe'));
      } finally {
        consoleSpy.mockRestore();
      }
      expect(seen).toHaveLength(1);

      // Recovery telemetry keeps the legacy ErrorTelemetryHook contract: the
      // hook receives a real OpenElementError (instanceof, severity, toJSON)
      // while still exposing the spec RuntimeErrorEvent fields.
      const legacy: OpenElementError[] = [];
      setErrorTelemetryHook((error: OpenElementError) => {
        legacy.push(error);
      });
      const recovery = {
        code: RuntimeErrorCode.CLAIM_RECOVERED,
        phase: 'claim' as const,
        message: 'Hydration claim recovered.',
        recoverable: true,
      };
      reportRuntimeErrorEvent(recovery);
      expect(legacy).toHaveLength(1);
      expect(legacy[0]).toBeInstanceOf(OpenElementError);
      expect(legacy[0]!.code).toBe(RuntimeErrorCode.CLAIM_RECOVERED);
      expect(legacy[0]!.phase).toBe('claim');
      expect(legacy[0]!.severity).toBe('error');
      expect(legacy[0]!.recoverable).toBe(true);
      expect(legacy[0]!.toJSON()).toMatchObject({
        code: RuntimeErrorCode.CLAIM_RECOVERED,
        phase: 'claim',
        recoverable: true,
      });
    } finally {
      resetErrorTelemetryHookForTests();
    }
  });

  test('errorCodes contains only catalogue error codes (no message strings)', () => {
    expect(Array.isArray(errorCodes)).toBe(true);
    expect(Object.isFrozen(errorCodes)).toBe(true);
    expect(errorCodes.length).toBeGreaterThan(20);
    expect(new Set(errorCodes).size).toBe(errorCodes.length);
    expect([...errorCodes]).toEqual([...errorCodes].sort());
    const legacy = new Set([
      'SSR_DOM_ACCESS_UNSUPPORTED',
      'RENDER_ERROR',
      'SSR_RENDER_ERROR',
      'UNKNOWN',
      'BOUNDARY_CAUGHT',
    ]);
    for (const code of errorCodes) {
      expect(
        code.startsWith('OE_') || code.startsWith('OPEN_ELEMENT_') || legacy.has(code),
        `unexpected catalogue entry ${code}`,
      ).toBe(true);
      expect(code).toMatch(/^[A-Z0-9_]+$/);
      expect(code).not.toContain(' ');
    }
    expect(errorCodes).toContain(RuntimeErrorCode.LIST_VALUE_NOT_ARRAY);
    expect(errorCodes).toContain(RuntimeErrorCode.CLAIM_RECOVERED);
    expect(errorCodes).toContain(RuntimeErrorCode.CLAIM_RECOVERY_FAILED);
    expect(errorCodes).toContain(ClaimErrorCode.STRUCTURE_MISMATCH);
    expect(errorCodes).toContain(ErrorCode.UNKNOWN);
  });
});
