// Hand-written descriptors exercise the original factory's compatibility edges.
// Ordinary generated classes, SSR adoption and hook lifetimes have their own
// browser consumers in the neighboring class, properties and lifecycle suites.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import {
  coercePropertyValue,
  convertFromAttribute,
  convertToAttribute,
} from '../../../element/src/internal/core/property-conversion.ts';
import { ELEMENT_CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';

const source = `
function Profile(props) {
  return <p data-count={props.count} hidden={props.enabled}>{props.label}</p>;
}
function Inner() {
  return <i>x</i>;
}
function Badge() {
  return <b><Inner /></b>;
}
function MountOnly(props) {
  return <div>{props.ok ? <Badge /> : null}</div>;
}
`;

let browser: Browser;
let bundle: string;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oe-shell-'));
  try {
    const front = compileFunctionModule(source, '/proj/shell.tsx', {
      importClassifier: ELEMENT_CLASSIFIER,
    });
    expect(front.diagnostics).toEqual([]);
    const generated = generateLeafModule(front.module!);
    expect(generated.diagnostics).toEqual([]);
    expect(generated.module).not.toContain('function MountOnly__claim');
    const runtime = join(REPO_ROOT, 'packages/element/src/internal/compiled');
    const entry = join(dir, 'entry.js');
    writeFileSync(join(dir, 'leaf.js'), generated.module!);
    writeFileSync(
      entry,
      [
        "export { createProfileRecipe, createMountOnlyRecipe } from './leaf.js';",
        `export { defineGeneratedElement } from ${JSON.stringify(join(runtime, 'generated-element/shell.ts'))};`,
        `export { createRecipe } from ${JSON.stringify(join(runtime, 'runtime/recipe.ts'))};`,
        `export { retainChildInstance, releaseChildInstance } from ${JSON.stringify(join(runtime, 'runtime/instance-ledger.ts'))};`,
      ].join('\n'),
    );
    bundle = (await buildGeneratedChunk(dir, entry, '__oeShell')).code;
  } finally {
    rmSync(dir, { recursive: true });
  }
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

async function openPage() {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({
    content: `
      const shellErrors = [];
      window.addEventListener('error', (event) => shellErrors.push(event.error?.code ?? event.message));
      const profileProperties = [
        { name: 'label', attribute: 'label', type: 'string', reflect: true },
        { name: 'count', attribute: 'count', type: 'number', reflect: true },
        { name: 'enabled', attribute: 'enabled', type: 'boolean', reflect: true, default: true },
      ];
    `,
  });
  return page;
}

test('conversion keeps numeric fallback and JSON attribute semantics', () => {
  const number = { type: 'number', converter: 'number', default: 5 } as const;
  const array = { type: 'array', converter: 'array', default: ['fallback'] } as const;
  const object = { type: 'object', converter: 'object', default: {} } as const;
  expect(convertFromAttribute(number, 'NaN')).toBe(0);
  expect(coercePropertyValue(number, '12')).toBe(12);
  expect(coercePropertyValue(number, 'NaN')).toBe(0);
  expect(coercePropertyValue(number, undefined)).toBe(5);
  expect(convertFromAttribute(array, '[1,2]')).toEqual([1, 2]);
  expect(convertFromAttribute(array, 'not-json')).toBe(array.default);
  expect(convertToAttribute(array, [1, 2])).toBe('[1,2]');
  expect(convertToAttribute(object, { a: 1 })).toBe('{"a":1}');
});

test('ownership validation rejects upgrade and every retry before applying earlier rows', async () => {
  const page = await openPage();
  try {
    const result = await page.evaluate(`(() => {
      document.body.innerHTML = '<oe-profile label="server"></oe-profile>';
      const el = document.body.firstElementChild;
      el.label = 'early';
      Object.defineProperty(el, 'count', { value: 7 });
      let calls = 0;
      __oeShell.defineGeneratedElement({
        tag: 'oe-profile',
        properties: profileProperties,
        createRecipe(...args) {
          calls++;
          return __oeShell.createProfileRecipe(...args);
        },
      });
      const snapshot = () => [
        Object.getOwnPropertyDescriptor(el, 'label')?.value, el.count,
        el.getAttribute('label'), el.childNodes.length, calls,
      ];
      const afterUpgrade = snapshot();
      el.remove();
      document.body.append(el);
      const afterReconnect = snapshot();
      let directError;
      try {
        el.connectedCallback();
      } catch (error) {
        directError = error.code;
      }
      return { afterUpgrade, afterReconnect, afterDirect: snapshot(), directError, shellErrors };
    })()`);
    const untouched = ['early', 7, 'server', 0, 0];
    const code = 'OEIR_SHELL_PRE_UPGRADE_PROPERTY_LOCKED';
    expect(result).toEqual({
      afterUpgrade: untouched,
      afterReconnect: untouched,
      afterDirect: untouched,
      directError: code,
      shellErrors: [code, code],
    });
  } finally {
    await page.close();
  }
});

test('a default own write yields to the attribute and reflected attributes restore defaults', async () => {
  const page = await openPage();
  try {
    const result = await page.evaluate(`(() => {
      document.body.innerHTML = '<oe-profile label="server" count="2" enabled="false"></oe-profile>';
      const el = document.body.firstElementChild;
      el.label = '';
      __oeShell.defineGeneratedElement({
        tag: 'oe-profile',
        properties: profileProperties,
        createRecipe: __oeShell.createProfileRecipe,
      });
      const p = el.firstElementChild;
      const snapshot = () => [
        Object.hasOwn(el, 'label'), el.label, el.count, el.enabled,
        el.getAttribute('label'), el.getAttribute('count'), el.getAttribute('enabled'),
        p.textContent, p.getAttribute('data-count'), p.hidden,
      ];
      const initial = snapshot();
      el.removeAttribute('label');
      el.removeAttribute('count');
      // Presence already equals the default, so the signal write short-circuits.
      el.removeAttribute('enabled');
      return { initial, afterRemoval: snapshot() };
    })()`);
    expect(result).toEqual({
      initial: [false, 'server', 2, true, 'server', '2', 'false', 'server', '2', true],
      afterRemoval: [false, '', 0, true, '', '0', '', '', '0', true],
    });
  } finally {
    await page.close();
  }
});

test('mount-only recipes reject borrowed DOM on every connect and remount their own DOM', async () => {
  const page = await openPage();
  try {
    const result = await page.evaluate(`(() => {
      __oeShell.defineGeneratedElement({
        tag: 'oe-mount-only',
        properties: [{ name: 'ok', attribute: 'ok', type: 'boolean' }],
        createRecipe: __oeShell.createMountOnlyRecipe,
      });
      const borrowed = document.createElement('oe-mount-only');
      borrowed.innerHTML = '<div><p>on</p></div>';
      const original = borrowed.firstChild;
      document.body.append(borrowed);
      borrowed.remove();
      document.body.append(borrowed);

      const owned = document.createElement('oe-mount-only');
      owned.setAttribute('ok', '');
      document.body.append(owned);
      const first = owned.firstChild;
      const mounted = owned.textContent;
      owned.remove();
      const detached = owned.childNodes.length;
      document.body.append(owned);
      const remounted = [owned.firstChild !== first, owned.childNodes.length, owned.textContent];
      owned.removeAttribute('ok');
      return {
        shellErrors, borrowedIdentity: borrowed.firstChild === original,
        borrowedHtml: borrowed.innerHTML, mounted, detached, remounted, updated: owned.textContent,
      };
    })()`);
    expect(result).toEqual({
      shellErrors: Array(2).fill('OE_RUNTIME_LEAF_CLAIM_UNAVAILABLE'),
      borrowedIdentity: true,
      borrowedHtml: '<div><p>on</p></div>',
      mounted: 'x',
      detached: 0,
      remounted: [true, 1, 'x'],
      updated: '',
    });
  } finally {
    await page.close();
  }
});

test('legacy retained hooks share bindings and prop invalidation across claims', async () => {
  const page = await openPage();
  try {
    const result = await page.evaluate(`(() => {
      const bindings = {};
      let setupCalls = 0;
      const connections = [];
      __oeShell.defineGeneratedElement({
        tag: 'oe-profile',
        properties: profileProperties,
        createInstance() {
          setupCalls++;
          return bindings;
        },
        createRecipe(owner, host) {
          connections.push({ owner, host });
          return __oeShell.createProfileRecipe(owner, host);
        },
      });
      const el = document.createElement('oe-profile');
      document.body.append(el);
      const node = el.firstChild;
      const first = connections[0];
      const version = first.host.propsChanged.value;
      el.remove();
      el.label = 'detached';
      document.body.append(el);
      const second = connections[1];
      return {
        setupCalls,
        freshConnection: first.owner.disposed && first.owner !== second.owner,
        sameBindings: first.host.bindings === bindings && second.host.bindings === bindings,
        changed: second.host.propsChanged === first.host.propsChanged &&
          second.host.propsChanged.value > version,
        sameNode: el.firstChild === node,
        text: el.textContent,
      };
    })()`);
    expect(result).toEqual({
      setupCalls: 1,
      freshConnection: true,
      sameBindings: true,
      changed: true,
      sameNode: true,
      text: 'detached',
    });
  } finally {
    await page.close();
  }
});

test.each(['detach', 'preserve', 'rollback'])(
  'legacy retained child release precedes instance cleanup during %s',
  async (mode) => {
    const page = await openPage();
    try {
      const result = await page.evaluate(`(() => {
        const mode = ${JSON.stringify(mode)};
        const order = [];
        let parent;
        let child;
        const tag = 'oe-owner';
        const message = (operation) => {
          try {
            operation();
            return null;
          } catch (error) {
            return error.code ?? error.message;
          }
        };
        __oeShell.defineGeneratedElement({
          tag,
          createInstance(owner) {
            parent = owner;
            owner.add(() => {
              order.push('parent');
              throw new Error('parent cleanup');
            });
            return {};
          },
          createRecipe(owner, host) {
            return __oeShell.createRecipe({
              definitionOwner: owner,
              source: 'legacy-retained-child',
              mount(scope) {
                child = __oeShell.retainChildInstance(host.instance, 'child', scope, (childScope) => {
                  childScope.add(() => {
                    order.push('child:' + parent.disposed);
                    throw new Error('child cleanup');
                  });
                  return {};
                });
                if (mode === 'rollback') throw new Error('mount failure');
                return [document.createElement('span')];
              },
            });
          },
        });
        const el = document.createElement(tag);
        document.body.append(el);
        const node = el.firstChild;
        const error = mode === 'rollback' ? shellErrors[0] : message(() => el.dispose(mode === 'detach'));
        if (mode === 'preserve') el.dispose(true);
        return {
          error, order,
          disposed: parent.disposed && child.scope.disposed,
          dom: el.firstChild === null ? 'empty' : el.firstChild === node ? 'preserved' : 'replaced',
          retainAfter: message(() => __oeShell.retainChildInstance(parent, 'child', null, () => ({}))),
          releaseAfter: message(() => __oeShell.releaseChildInstance(parent, 'child')),
        };
      })()`);
      expect(result).toEqual({
        error: mode === 'rollback' ? 'Uncaught Error: mount failure' : 'child cleanup',
        order: ['child:false', 'parent'],
        disposed: true,
        dom: mode === 'preserve' ? 'preserved' : 'empty',
        retainAfter: 'OE_KERNEL_DISPOSED',
        releaseAfter: null,
      });
    } finally {
      await page.close();
    }
  },
);
