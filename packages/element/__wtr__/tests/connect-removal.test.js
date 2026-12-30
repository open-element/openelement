import { expect, test } from 'vitest';
import { ensurePreHydrationClickCapture } from '@openelement/element/internal/document-services';
import { createRecipe } from '@openelement/element/internal/compiled/leaf-runtime';
import {
  createDirectShadowElementClass,
  createGeneratedElementClass,
} from '@openelement/element/internal/compiled/generated-element/shell';

for (const [driver, define] of [
  ['direct', createDirectShadowElementClass],
  ['shell', createGeneratedElementClass],
]) {
  for (const reinsert of [false, true]) {
    test(`${driver} releases a subscription that removes its host during connect (reinsert=${reinsert})`, () => {
      const tag = `oe-sync-remove-${driver}-${reinsert}`;
      const signals = [];
      const cleanups = [];
      const listeners = new Set();
      const host = document.createElement(tag);
      // A subscription can synchronously notify the application before it
      // returns its unsubscribe callback to the connection owner.
      const ctor = define({
        tag,
        root: 'shadow-open',
        createRecipe(owner) {
          const signal = owner.signal;
          signals.push(signal);
          listeners.add(signal);
          if (signals.length === 1) {
            host.remove();
            if (reinsert) document.body.append(host);
          }
          owner.add(() => {
            cleanups.push(signal.aborted);
            listeners.delete(signal);
          });
          return createRecipe({
            definitionOwner: owner,
            source: tag,
            mount: () => [document.createElement('output')],
          });
        },
      });
      customElements.define(tag, ctor);
      try {
        document.body.append(host);
        expect(cleanups).toEqual([true]);
        expect(listeners.size).toBe(reinsert ? 1 : 0);
        if (!reinsert) document.body.append(host);
        expect(signals).toHaveLength(2);
        expect(signals[1].aborted).toBe(false);
        expect(host.shadowRoot.querySelectorAll('output')).toHaveLength(1);
        host.remove();
        expect(cleanups).toEqual([true, true]);
        expect(listeners.size).toBe(0);
      } finally {
        host.remove();
      }
    });
  }

  for (const phase of ['setup', 'replay', 'detach']) {
    test(`${driver} handles queued clicks and edits during ${phase}`, () => {
      const tag = `oe-sync-move-${driver}-${phase}`;
      const host = document.createElement(tag);
      const root = host.attachShadow({ mode: 'open' });
      const button = document.createElement('button');
      const destination = document.createElement('aside');
      const input = document.createElement('input');
      root.append(button, input);
      document.body.append(host, destination);
      const edits = [];
      let clicks = 0;
      let connects = 0;
      try {
        ensurePreHydrationClickCapture(document, [tag]);
        button.click();
        input.value = 'draft';
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        const ctor = define({
          tag,
          root: 'shadow-open',
          createRecipe(owner) {
            if (++connects === 1 && phase === 'setup') destination.append(host);
            return createRecipe({
              definitionOwner: owner,
              source: tag,
              mount() {
                throw Error('Expected the existing button');
              },
              claim() {
                const options = { signal: owner.signal };
                button.addEventListener('click', () => {
                  if (++clicks !== 1) return;
                  if (phase === 'replay') destination.append(host);
                  if (phase === 'detach') host.remove();
                }, options);
                input.addEventListener('input', () => edits.push(input.value), options);
                return [button, input];
              },
            });
          },
        });
        customElements.define(tag, ctor);
        expect(clicks).toBe(1);
        if (phase === 'detach') {
          expect(host.isConnected).toBe(false);
          expect(edits).toEqual([]);
          destination.append(host);
        }
        const expected = phase === 'detach' ? [] : ['draft'];
        expect(input.value).toBe('draft');
        expect(host.parentNode).toBe(destination);
        expect(connects).toBe(2);
        expect(edits).toEqual(expected);
        expect(root.firstChild).toBe(button);
        button.click();
        expect(clicks).toBe(2);
        host.remove();
        button.click();
        expect(clicks).toBe(2);
        destination.append(host);
        button.click();
        expect(clicks).toBe(3);
        expect(edits).toEqual(expected);
      } finally {
        host.remove();
        destination.remove();
      }
    });
  }
}
