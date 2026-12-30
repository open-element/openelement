import { assert, describe, it } from 'vitest';
import { WtrEmitterElement } from '../fixtures/wtr-emitter.tsx';
import { waitFor } from './helpers.js';

customElements.define('wtr-emitter', WtrEmitterElement);
await customElements.whenDefined('wtr-emitter');

describe('native emit intrinsic in the browser', () => {
  it('dispatches a bubbling composed CustomEvent from the shadow host and returns dispatchEvent', async () => {
    const host = document.createElement('wtr-emitter');
    document.body.appendChild(host);
    await waitFor(() => host.shadowRoot !== null, 'the shadow root to attach');
    const shadow = host.shadowRoot;
    const seen = [];
    const onSeat = (event) => {
      seen.push({
        type: event.type,
        detail: event.detail,
        bubbles: event.bubbles,
        composed: event.composed,
        targetIsHost: event.target === host,
        pathIncludesHost: event.composedPath().includes(host),
      });
    };
    const onCancel = (event) => {
      event.preventDefault();
      seen.push({
        type: event.type,
        cancelable: event.cancelable,
        defaultPrevented: event.defaultPrevented,
        targetIsHost: event.target === host,
      });
    };
    document.addEventListener('seat-change', onSeat);
    document.addEventListener('cancelable-change', onCancel);
    try {
      const output = shadow.querySelector('#result');
      shadow.querySelector('#emit').click();
      await waitFor(() => output.textContent === 'true', 'the emit result to update');
      shadow.querySelector('#cancel').click();
      await waitFor(() => output.textContent === 'false', 'the cancelable result to update');
      assert.deepEqual(seen, [
        {
          type: 'seat-change',
          detail: { count: 2 },
          bubbles: true,
          composed: true,
          targetIsHost: true,
          pathIncludesHost: true,
        },
        {
          type: 'cancelable-change',
          cancelable: true,
          defaultPrevented: true,
          targetIsHost: true,
        },
      ]);
    } finally {
      document.removeEventListener('seat-change', onSeat);
      document.removeEventListener('cancelable-change', onCancel);
      host.remove();
    }
  });
});
