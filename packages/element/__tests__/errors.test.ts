import { expect, test } from 'vitest';
import { OpenElementError, reportError, setErrorTelemetryHook } from '../src/index.ts';
import { resetErrorTelemetryHookForTests } from '../src/internal/core/errors.ts';

test('setErrorTelemetryHook is reconfigurable (#1099)', () => {
  resetErrorTelemetryHookForTests();
  try {
    let received: string | null = null;
    setErrorTelemetryHook((e) => {
      received = e.message;
    });
    let replacement = '';
    setErrorTelemetryHook((error) => {
      replacement = error.message;
    });
    reportError(new OpenElementError('boom'));
    expect(received).toEqual(null);
    expect(replacement).toEqual('boom');
  } finally {
    resetErrorTelemetryHookForTests();
  }
});

test('reportError falls back to console.error when no hook is set (#644)', () => {
  resetErrorTelemetryHookForTests();
  const original = console.error;
  const messages: string[] = [];
  console.error = (...args: unknown[]) => messages.push(args.join(' '));
  try {
    reportError(new OpenElementError('fallback'));
    expect(messages.length).toEqual(1);
    expect(messages[0].includes('fallback')).toEqual(true);
  } finally {
    console.error = original;
    resetErrorTelemetryHookForTests();
  }
});

// The legacy renderToString telemetry-routing and control-flow-rethrow tests were
// deleted with the legacy renderer: the 0.44 renderToString (public-runtime.ts)
// fails closed for uncompiled classes and never invokes component code, so
// there is no render error to route. Fail-closed coverage:
// __tests__/compiled-runtime/facade.test.ts ('renderToString fails closed').

// RK-14: the hook slot is single-owner by design (#1099: a later install
// replaces), but an installer must be able to hand its slot back. The
// unsubscribe is token-checked: a replaced hook's disposer is a no-op, so it
// can never clear the newer owner's hook.

/** Run `body` with console.error captured, restoring the original afterwards. */
function captureConsoleError(body: () => void): string[] {
  const original = console.error;
  const messages: string[] = [];
  console.error = (...args: unknown[]) => messages.push(args.map(String).join(' '));
  try {
    body();
  } finally {
    console.error = original;
  }
  return messages;
}

test('setErrorTelemetryHook returns an unsubscribe that restores the fallback (RK-14)', () => {
  resetErrorTelemetryHookForTests();
  try {
    const received: string[] = [];
    const unsubscribe = setErrorTelemetryHook((error) => received.push(error.message));
    reportError(new OpenElementError('hooked'));
    expect(received).toEqual(['hooked']);

    unsubscribe();
    const fallback = captureConsoleError(() => reportError(new OpenElementError('after')));
    expect(received, 'the removed hook receives nothing').toEqual(['hooked']);
    expect(fallback.join('\n')).toContain('after');

    // Disposing twice (or after the slot was already reset) is a no-op.
    unsubscribe();
    expect(
      captureConsoleError(() => reportError(new OpenElementError('again'))).join('\n'),
    ).toContain('again');
  } finally {
    resetErrorTelemetryHookForTests();
  }
});

test('a replaced hook cannot be cleared by the predecessor disposer (RK-14)', () => {
  resetErrorTelemetryHookForTests();
  try {
    const events: string[] = [];
    const unsubscribeFirst = setErrorTelemetryHook((error) =>
      events.push(`first:${error.message}`),
    );
    const unsubscribeSecond = setErrorTelemetryHook((error) =>
      events.push(`second:${error.message}`),
    );

    unsubscribeFirst();
    reportError(new OpenElementError('still-second'));
    expect(events, 'the current hook stays installed').toEqual(['second:still-second']);

    unsubscribeSecond();
    const fallback = captureConsoleError(() => reportError(new OpenElementError('fallback')));
    expect(events).toEqual(['second:still-second']);
    expect(fallback.join('\n')).toContain('fallback');
  } finally {
    resetErrorTelemetryHookForTests();
  }
});

test('a reused telemetry callback has an independent registration', () => {
  const messages: string[] = [];
  const hook: Parameters<typeof setErrorTelemetryHook>[0] = (error) => {
    messages.push(error.message);
  };
  const disposeFirst = setErrorTelemetryHook(hook);
  const disposeSecond = setErrorTelemetryHook(hook);
  try {
    const error = new OpenElementError('second registration');
    disposeFirst();
    expect(captureConsoleError(() => reportError(error))).toEqual([]);
    expect(messages).toEqual(['second registration']);
    disposeSecond();
    expect(captureConsoleError(() => reportError(error)).join('\n')).toContain(error.message);
    expect(messages).toEqual(['second registration']);
  } finally {
    disposeSecond();
  }
});
