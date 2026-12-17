import { afterEach, beforeEach, describe, it, assert } from 'vitest';
import { failNextThemeSetup, themeWrites } from '../fixtures/context-token.ts';
import ContextProvider, { ContextProvider__ssr } from '../fixtures/wtr-context-provider.tsx';
import ContextReader, { ContextReader__ssr } from '../fixtures/wtr-context-reader.tsx';

customElements.define('wtr-context-provider', ContextProvider);
customElements.define('wtr-context-reader', ContextReader);

// Capture only the deliberate activation failures so each test can repair the
// DOM and exercise the next native connectedCallback.
function registerRetryHost(tag, ElementClass) {
  customElements.define(
    tag,
    class extends ElementClass {
      connectedCallback() {
        this.connectionError = undefined;
        try {
          super.connectedCallback();
        } catch (error) {
          this.connectionError = error;
        }
      }
    },
  );
}
registerRetryHost('wtr-context-retry-reader', ContextReader);
registerRetryHost('wtr-context-retry-provider', ContextProvider);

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
    observer.observe(parent, {
      childList: true,
      characterData: true,
      attributes: true,
      subtree: true,
    });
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

describe('generated context activation rollback', () => {
  for (const failure of ['setup', 'claim']) {
    it(`releases discarded consumer registrations after a failed first ${failure}`, () => {
      const parent = mountProvider(1);
      const reader = document.createElement('wtr-context-retry-reader');
      if (failure === 'setup') failNextThemeSetup();
      else reader.innerHTML = '<b>mismatched server markup</b>';

      parent.append(reader);
      assert.match(
        reader.connectionError?.message ?? '',
        failure === 'setup' ? /fixture setup failed/ : /OEIR_LEAF_CLAIM_MISMATCH/,
      );
      const attemptedWrites = failure === 'setup' ? [] : ['v1'];
      assert.deepEqual(themeWrites, attemptedWrites);

      parent.seed = 11;
      assert.deepEqual(themeWrites, attemptedWrites, 'failed activation released the bridge');
      reader.remove();
      if (failure === 'claim') reader.innerHTML = ContextReader__ssr({}, { bindings: {} });
      const serverParagraph = reader.querySelector('p');
      parent.seed = 2;
      parent.append(reader);
      assert.isUndefined(reader.connectionError);

      assert.strictEqual(reader.textContent, 'v2');
      if (serverParagraph !== null) assert.strictEqual(reader.querySelector('p'), serverParagraph);
      parent.seed = 3;
      assert.strictEqual(reader.textContent, 'v3');
      assert.deepEqual(themeWrites, [...attemptedWrites, 'v2', 'v3']);
    });
  }

  it('keeps the retained consumer registration after a failed reconnect claim', () => {
    const parent = mountProvider(1);
    const reader = document.createElement('wtr-context-retry-reader');
    parent.append(reader);
    const paragraph = reader.querySelector('p');

    reader.remove();
    reader.innerHTML = '<b>mismatched reconnect markup</b>';
    parent.seed = 2;
    parent.append(reader);
    assert.match(reader.connectionError?.message ?? '', /OEIR_LEAF_CLAIM_MISMATCH/);
    parent.seed = 11;
    assert.deepEqual(themeWrites, ['v1', 'v2'], 'failed reconnect released the bridge');

    reader.remove();
    reader.replaceChildren(paragraph);
    parent.seed = 3;
    parent.append(reader);
    assert.isUndefined(reader.connectionError);
    assert.strictEqual(reader.querySelector('p'), paragraph);
    assert.strictEqual(reader.textContent, 'v3');
    parent.seed = 4;
    assert.strictEqual(reader.textContent, 'v4');
    assert.deepEqual(themeWrites, ['v1', 'v2', 'v3', 'v4']);
  });

  for (const detach of [false, true]) {
    it(`recreates provider context on remount after dispose(${detach})`, () => {
      const parent = document.createElement('wtr-context-retry-provider');
      parent.seed = 1;
      region.append(parent);
      const previousSpan = parent.querySelector('span');
      assert.strictEqual(previousSpan.textContent, 'v1');

      parent.remove();
      parent.dispose(detach);
      assert.strictEqual(parent.querySelector('span'), detach ? null : previousSpan);
      parent.seed = 2;
      region.append(parent);
      assert.isUndefined(parent.connectionError);
      const activeSpan = parent.querySelector('span');
      if (detach) assert.notStrictEqual(activeSpan, previousSpan);
      else assert.strictEqual(activeSpan, previousSpan);
      assert.strictEqual(activeSpan.textContent, 'v2');
      parent.seed = 3;
      assert.strictEqual(activeSpan.textContent, 'v3');
    });
  }
});
