import { afterEach, beforeEach, it, assert } from 'vitest';
import { secondaryContext, themeContext, themeWrites } from '../fixtures/context-token.ts';
import ProtocolContextReader, {
  ProtocolContextReader__ssr,
} from '../fixtures/wtr-context-protocol.tsx';

const readerTag = 'wtr-context-protocol';
customElements.define(
  readerTag,
  class extends ProtocolContextReader {
    connectedCallback() {
      this.connectionError = undefined;
      try {
        super.connectedCallback();
      } catch (error) {
        this.connectionError = error;
      }
    }

    disconnectedCallback() {
      this.disconnectionError = undefined;
      try {
        super.disconnectedCallback();
      } catch (error) {
        this.disconnectionError = error;
      }
    }
  },
);

let region;
beforeEach(() => {
  region = document.createElement('div');
  document.body.append(region);
  themeWrites.length = 0;
});
afterEach(() => region.remove());

function mountProvider(label, error, secondaryError) {
  const host = document.createElement('section');
  const callbacks = new Map();
  const attempted = [];
  host.addEventListener('context-request', (request) => {
    const name =
      request.context === themeContext.key
        ? 'primary'
        : request.context === secondaryContext.key
          ? 'secondary'
          : undefined;
    if (name === undefined || !request.subscribe) return;
    request.stopImmediatePropagation();
    callbacks.set(name, request.callback);
    request.callback(`${label}-${name}`, () => {
      attempted.push(name);
      if (name === 'primary' && error !== undefined) {
        // A failing provider can publish synchronously from its cleanup.
        callbacks.get('secondary')?.(`${label}-while-releasing`);
        throw error;
      }
      if (name === 'secondary' && secondaryError !== undefined) throw secondaryError;
      callbacks.delete(name);
    });
  });
  region.append(host);
  return { host, callbacks, attempted };
}

for (const throws of [false, true]) {
  it(`disconnect releases both context subscriptions when provider cleanup ${throws ? 'throws' : 'succeeds'}`, () => {
    const error = throws ? new Error('primary provider unsubscribe failed') : undefined;
    const old = mountProvider('old', error);
    const next = mountProvider('new');
    const reader = document.createElement(readerTag);
    old.host.append(reader);
    assert.isUndefined(reader.connectionError);
    const paragraph = reader.querySelector('p');
    assert.strictEqual(paragraph.textContent, 'old-primary / old-secondary');

    const staleCallbacks = [...old.callbacks.values()];
    themeWrites.length = 0;
    reader.remove();
    staleCallbacks.forEach((callback) => callback('detached-late'));
    const detachedWrites = themeWrites.splice(0);
    assert.strictEqual(reader.disconnectionError, error);

    next.host.append(reader);
    assert.isUndefined(reader.connectionError);
    staleCallbacks.forEach((callback) => callback('reconnected-late'));
    next.callbacks.get('secondary')('new-secondary-updated');
    assert.deepEqual(
      { attempts: old.attempted, detachedWrites, reconnectedWrites: themeWrites },
      {
        attempts: ['primary', 'secondary'],
        detachedWrites: [],
        reconnectedWrites: ['new-primary', 'new-secondary', 'new-secondary-updated'],
      },
    );
    assert.strictEqual(reader.querySelector('p'), paragraph);
    assert.strictEqual(paragraph.textContent, 'new-primary / new-secondary-updated');
    reader.remove();
    assert.deepEqual(next.attempted, ['primary', 'secondary']);
  });
}

it('keeps the original claim error and releases every failed activation subscription before retry', () => {
  const error = new Error('provider teardown failed during claim rollback');
  const old = mountProvider('old', error);
  const next = mountProvider('new');
  const reader = document.createElement(readerTag);
  reader.innerHTML = '<b>mismatched server markup</b>';
  old.host.append(reader);
  assert.match(reader.connectionError?.message ?? '', /OEIR_LEAF_CLAIM_MISMATCH/);
  const rollbackWrites = themeWrites.splice(0);
  for (const callback of old.callbacks.values()) callback('failed-claim-late');
  const failedClaimWrites = themeWrites.splice(0);
  reader.remove();
  assert.isUndefined(reader.disconnectionError);
  reader.innerHTML = ProtocolContextReader__ssr({}, { bindings: {} });
  const paragraph = reader.querySelector('p');
  next.host.append(reader);
  assert.isUndefined(reader.connectionError);
  for (const callback of old.callbacks.values()) callback('retry-late');

  assert.deepEqual(
    { attempts: old.attempted, rollbackWrites, failedClaimWrites, retryWrites: themeWrites },
    {
      attempts: ['primary', 'secondary'],
      rollbackWrites: ['old-primary', 'old-secondary'],
      failedClaimWrites: [],
      retryWrites: ['new-primary', 'new-secondary'],
    },
  );
  assert.strictEqual(reader.querySelector('p'), paragraph);
  assert.strictEqual(paragraph.textContent, 'new-primary / new-secondary');
});

it('reports the first teardown error and can remount the same node after explicit disposal', () => {
  const first = new Error('first provider teardown failed');
  const second = new Error('second provider teardown failed');
  const old = mountProvider('old', first, second);
  const next = mountProvider('new');
  const reader = document.createElement(readerTag);
  old.host.append(reader);
  assert.isUndefined(reader.connectionError);
  const paragraph = reader.querySelector('p');

  let disposalError;
  try {
    reader.dispose(false);
  } catch (error) {
    disposalError = error;
  }
  assert.strictEqual(disposalError, first);
  assert.deepEqual(old.attempted, ['primary', 'secondary']);
  const previousWrites = [...themeWrites];
  for (const callback of old.callbacks.values()) callback('disposed-late');
  assert.deepEqual(themeWrites, previousWrites);

  reader.remove();
  next.host.append(reader);
  assert.isUndefined(reader.connectionError);
  for (const callback of old.callbacks.values()) callback('remounted-late');
  assert.deepEqual(themeWrites, [...previousWrites, 'new-primary', 'new-secondary']);
  assert.strictEqual(reader.querySelector('p'), paragraph);
  assert.strictEqual(paragraph.textContent, 'new-primary / new-secondary');
});
