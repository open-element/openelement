import { expect, test } from 'vitest';
import { trustedHtml } from '../../src/internal/core/security.ts';
import { __h } from '../../src/server.ts';

test('__h coerces children in order, skipping holes and ignoring appended entries', () => {
  const children: unknown[] = [null, undefined, 0, false, Symbol('text')];
  Object.defineProperty(children, 5, {
    get() {
      children.push('late');
      return {
        toString() {
          children[6] = 'updated';
          return 'first';
        },
      };
    },
  });
  children[8] = 'last';
  const sparse = new Proxy(children, {
    get(target, key, receiver) {
      if (key === '7') throw new Error('read a hole');
      return Reflect.get(target, key, receiver);
    },
  });
  expect(__h('p', {}, sparse)).toBe('<p>0falseSymbol(text)firstupdatedlast</p>');
});

test('__h ignores children for void elements and trusted HTML, including empty HTML', () => {
  const children = Object.defineProperty(['unused'], 0, {
    get() {
      throw new Error('read unused children');
    },
  });
  expect(__h('br', {}, children)).toBe('<br>');
  expect(__h('div', { innerHTML: trustedHtml('') }, children)).toBe('<div></div>');
});
