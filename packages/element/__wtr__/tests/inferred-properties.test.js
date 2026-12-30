import { assert, describe, it } from 'vitest';
import { WtrInferredPropsElement } from '../fixtures/wtr-inferred-props.tsx';
import { waitFor } from './helpers.js';

customElements.define('wtr-inferred-props', WtrInferredPropsElement);
await customElements.whenDefined('wtr-inferred-props');

describe('typed props without openElement.properties', () => {
  it('observes attributes, coerces primitive types and updates reactively', async () => {
    const host = document.createElement('wtr-inferred-props');
    document.body.appendChild(host);
    await waitFor(() => host.shadowRoot !== null, 'the shadow root to attach');
    const output = host.shadowRoot.querySelector('#seat');
    assert.deepEqual(
      [...(host.constructor.observedAttributes ?? [])],
      ['price', 'label', 'active'],
    );
    assert.strictEqual(host.price, 0);
    assert.strictEqual(host.label, undefined);
    assert.strictEqual(host.active, false);
    assert.strictEqual(output.textContent, ':0:false');

    host.setAttribute('price', '12');
    host.setAttribute('label', 'Seat');
    host.setAttribute('active', '');
    await waitFor(() => output.textContent === 'Seat:12:true', 'attribute coercion');
    assert.strictEqual(host.price, 12);
    assert.strictEqual(host.label, 'Seat');
    assert.strictEqual(host.active, true);
    assert.strictEqual(output.getAttribute('data-active'), 'true');

    host.setAttribute('price', '7');
    host.removeAttribute('active');
    await waitFor(() => output.textContent === 'Seat:7:false', 'attribute update');
    assert.strictEqual(host.price, 7);
    assert.strictEqual(host.active, false);

    host.label = 42;
    host.active = 1;
    await waitFor(() => output.textContent === '42:7:true', 'property coercion');
    assert.strictEqual(host.label, '42');
    assert.strictEqual(host.active, true);
    host.remove();
  });
});
