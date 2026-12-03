import { assert } from 'chai';
import { themeWrites } from '../fixtures/context-token.ts';
import ContextProvider, { ContextProvider__ssr } from '../generated/wtr-context-provider.ts';
import ContextReader from '../generated/wtr-context-reader.ts';

customElements.define('wtr-context-provider', ContextProvider);
customElements.define('wtr-context-reader', ContextReader);

let region;

beforeEach(() => {
  region = document.createElement('div');
  document.body.append(region);
  themeWrites.length = 0;
});

afterEach(() => {
  region.remove();
});

function mountProvider(seed) {
  const provider = document.createElement('wtr-context-provider');
  provider.seed = seed;
  region.append(provider);
  return provider;
}

describe('generated DOM context ownership', () => {
  const oldParentActions = {
    'ordinary reparenting': () => {},
    'old parent reconnecting first': (parent) => {
      parent.remove();
      region.append(parent);
    },
    'old parent being destroyed': (parent) => {
      parent.remove();
      parent.dispose();
    },
  };

  for (const [name, changeOldParent] of Object.entries(oldParentActions)) {
    it(`rebinds after ${name}`, async () => {
      const oldParent = mountProvider(1);
      const newParent = mountProvider(2);
      const reader = document.createElement('wtr-context-reader');
      oldParent.append(reader);
      const paragraph = reader.querySelector('p');
      const trace = [reader.textContent];

      reader.remove();
      oldParent.seed = 11;
      trace.push(reader.textContent);
      changeOldParent(oldParent);
      oldParent.seed = 12;
      await Promise.resolve();
      trace.push(reader.textContent);
      const detachedWrites = themeWrites.slice(1);

      newParent.append(reader);
      await Promise.resolve();
      trace.push(reader.textContent);
      newParent.seed = 3;
      oldParent.seed = 13;
      await Promise.resolve();
      trace.push(reader.textContent);

      assert.deepEqual(trace, ['v1', 'v1', 'v1', 'v2', 'v3']);
      assert.deepEqual(detachedWrites, [], 'detached bridge received no writes');
      assert.deepEqual(themeWrites, ['v1', 'v2', 'v3'], 'one bridge write per value');
      assert.strictEqual(reader.querySelector('p'), paragraph, 'the mounted paragraph is retained');
      assert.strictEqual(reader.parentNode, newParent);
    });
  }

  it('keeps a DOM reader and hostless owner live across same-parent moves and repeated mounts', async () => {
    const parent = mountProvider(1);
    const hostless = parent.querySelector('span');
    const reader = document.createElement('wtr-context-reader');
    const outlet = document.createElement('div');
    const shadow = parent.querySelector('section').attachShadow({ mode: 'open' });
    shadow.append(reader, outlet);
    const paragraph = reader.querySelector('p');

    outlet.append(reader);
    for (const seed of [2, 3]) {
      parent.remove();
      parent.seed = seed;
      region.append(parent);
      await Promise.resolve();
      assert.strictEqual(paragraph.textContent, `v${seed}`);
      assert.strictEqual(hostless.textContent, `v${seed}`);
    }

    assert.strictEqual(reader.querySelector('p'), paragraph);
    assert.strictEqual(parent.querySelector('span'), hostless);
    assert.deepEqual(themeWrites, ['v1', 'v1', 'v2', 'v3']);
  });

  it('claims server markup with its provided value, then updates the same node', async () => {
    const parent = document.createElement('wtr-context-provider');
    parent.setAttribute('seed', '2');
    parent.innerHTML = ContextProvider__ssr({ seed: 2 }, { bindings: {} });
    const hostless = parent.querySelector('span');
    assert.strictEqual(hostless.textContent, 'v2');
    const observer = new MutationObserver(() => {});
    observer.observe(parent, { childList: true, characterData: true, attributes: true, subtree: true });
    try {
      region.append(parent);
      assert.deepEqual(observer.takeRecords(), [], 'initial claim preserves matching server bytes');
      assert.strictEqual(parent.querySelector('span'), hostless);

      parent.seed = 3;
      await Promise.resolve();
      assert.strictEqual(hostless.textContent, 'v3');
      assert.strictEqual(parent.querySelector('span'), hostless);
    } finally {
      observer.disconnect();
    }
  });
});
