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

test('__h reads a proxied array length once and truncates before visiting children', () => {
  let reads = 0;
  const children = new Proxy(['first', 'second'], {
    get(target, key, receiver) {
      if (key === 'length') {
        reads++;
        return 1.5;
      }
      return Reflect.get(target, key, receiver);
    },
  });
  expect(__h('p', {}, children)).toBe('<p>first</p>');
  expect(reads).toBe(1);
});

test('__h handles empty and invalid array lengths before inspecting any child', () => {
  const render = (length: number | bigint) =>
    __h(
      'p',
      {},
      new Proxy(['unused'], {
        get(target, key, receiver) {
          return key === 'length' ? length : Reflect.get(target, key, receiver);
        },
        has() {
          throw new Error('inspected a child');
        },
      }),
    );
  expect(render(-1)).toBe('<p></p>');
  expect(render(NaN)).toBe('<p></p>');
  expect(() => render(1n)).toThrow(TypeError);
  for (const length of [Infinity, 2 ** 32]) {
    expect(() => render(length)).toThrow(
      expect.objectContaining({ code: 'OE_SERVER_CHILDREN_LENGTH_OVERFLOW', phase: 'ssr' }),
    );
  }
});

test('__h treats omitted and legacy empty attributes alike without bypassing tag checks', () => {
  for (const attrs of [undefined, {}]) {
    expect(__h('p', attrs, ['body'])).toBe('<p>body</p>');
    expect(__h('br', attrs)).toBe('<br>');
    expect(() => __h('script', attrs)).toThrow(
      expect.objectContaining({ code: 'OE_INVALID_TAG_NAME', phase: 'validation' }),
    );
  }
});
