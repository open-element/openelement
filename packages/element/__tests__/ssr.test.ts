import { describe, expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  __h,
  __t,
  documentStreamParts,
  escapeAttr,
  escapeHtml,
  renderAttr,
  renderIslandHost,
  renderToStream,
  renderToString,
  trustedHtml,
  isTrustedHtml,
  wrapInDocument,
} from '../src/ssr/index.ts';

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

describe('ssr escaping and rendering', () => {
  test('escapes HTML and attributes', () => {
    expect(escapeHtml(`<script>"'&</script>`)).toBe(
      '&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;',
    );
    expect(escapeAttr('a&b<c>d"e')).toBe('a&amp;b&lt;c&gt;d&quot;e');
  });

  test('__t escapes text and passes TrustedHtml raw', () => {
    expect(__t('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(__t(trustedHtml('<b>ok</b>'))).toBe('<b>ok</b>');
    expect(__t(42)).toBe('42');
    expect(__t(null)).toBe('');
    expect(__t(false)).toBe('');
    expect(isTrustedHtml(trustedHtml('<i/>'))).toBe(true);
    expect(isTrustedHtml('<i/>')).toBe(false);
    expect(isTrustedHtml({ html: '<i/>' })).toBe(false);
  });

  test('renderAttr enforces names, URL sinks and ARIA booleans', () => {
    expect(renderAttr('class', 'a&b')).toBe(' class="a&amp;b"');
    expect(renderAttr('disabled', true)).toBe(' disabled=""');
    expect(renderAttr('disabled', false)).toBe('');
    expect(renderAttr('title', null)).toBe('');
    expect(renderAttr('aria-hidden', true)).toBe(' aria-hidden="true"');
    expect(renderAttr('aria-hidden', false)).toBe(' aria-hidden="false"');
    expect(renderAttr('aria-label', '<x>')).toBe(' aria-label="&lt;x&gt;"');
    expect(renderAttr('href', '/safe?next=javascript:alert(1)')).toBe(
      ' href="/safe?next=javascript:alert(1)"',
    );
    for (const [name, value] of [
      ['href', 'javascript:alert(1)'],
      ['src', '  JaVaScRiPt:alert(1)'],
      ['action', 'data:text/html,x'],
    ] as const) {
      try {
        renderAttr(name, value);
        throw new Error('expected throw');
      } catch (error) {
        expect(error).toBeInstanceOf(OpenElementError);
        expect((error as OpenElementError).code).toBe('OE_UNSAFE_URL_SINK');
      }
    }
    for (const name of ['onclick', 'onLoad', 'a b', 'x"=y', 'a/b']) {
      try {
        renderAttr(name, 'x');
        throw new Error('expected throw');
      } catch (error) {
        expect(error).toBeInstanceOf(OpenElementError);
        expect((error as OpenElementError).code).toBe('OE_UNSAFE_ATTR_NAME');
      }
    }
  });

  test('__h serializes elements, children, arrays and trusted HTML', () => {
    expect(__h('div', { class: 'a', hidden: false }, 'hi')).toBe('<div class="a">hi</div>');
    expect(__h('br', null)).toBe('<br>');
    expect(__h('p', null, ['a', __t('<b>'), trustedHtml('<em>x</em>')])).toBe(
      '<p>a&lt;b&gt;<em>x</em></p>',
    );
    expect(__h('div', { innerHTML: trustedHtml('<span>ok</span>') })).toBe(
      '<div><span>ok</span></div>',
    );
    expect(() => __h('div', { innerHTML: '<span>raw</span>' })).toThrowError(OpenElementError);
    expect(() => __h('DIV', null)).toThrowError(OpenElementError);
  });
});

describe('renderIslandHost', () => {
  test('renders light light host with marker attrs and escaped props', () => {
    const html = renderIslandHost({
      tag: 'my-counter',
      root: 'light',
      hydrate: 'visible',
      props: { start: 3, label: '"<x>' },
      children: __h('output', null, '3'),
    });
    expect(html).toContain('<my-counter data-oe-ssr="" data-oe-activate="visible"');
    expect(html).toContain('data-oe-props="{&quot;start&quot;:3,&quot;label&quot;:');
    expect(html).toContain('<output>3</output></my-counter>');
    expect(html).not.toContain('<template');
  });

  test('renders shadow DSD template with leading marked styles and slot children', () => {
    const html = renderIslandHost({
      tag: 'my-shadow',
      root: 'shadow',
      hydrate: 'load',
      styles: ['/a.css', '/b.css'],
      shadow: __h('button', null, '+'),
      children: __h('span', { slot: 'icon' }, 'light'),
    });
    expect(html).toContain('<template shadowrootmode="open">');
    expect(html.indexOf('/a.css')).toBeLessThan(html.indexOf('<button>+</button>'));
    expect(html).toContain('<link rel="stylesheet" href="/a.css" data-oe-static-styles>');
    expect(html).toContain('</template><span slot="icon">light</span></my-shadow>');
    const closed = renderIslandHost({
      tag: 'my-closed',
      root: 'closed',
      shadowDelegatesFocus: true,
      shadow: 'x',
    });
    expect(closed).toContain('<template shadowrootmode="closed" shadowrootdelegatesfocus="">');
    expect(() =>
      renderIslandHost({ tag: 'my-bad', root: 'shadow', styles: ['javascript:alert(1)'] }),
    ).toThrowError(OpenElementError);
  });
});

describe('streaming SSR', () => {
  test('renderToString resolves sync values, arrays, TrustedHtml, promises and async iterables in order', async () => {
    async function* chunks() {
      yield 'a';
      await Promise.resolve();
      yield trustedHtml('<b>c</b>');
    }
    const result = await renderToString([
      'head',
      Promise.resolve('middle'),
      chunks(),
      __h('p', null, 'tail'),
    ]);
    expect(result).toBe('headmiddlea<b>c</b><p>tail</p>');
  });

  test('renderToStream emits bytes incrementally in order', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* stream() {
      yield 'first';
      await gate;
      yield 'second';
    }
    const reader = renderToStream(stream()).getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toBe('first');
    release();
    const second = await reader.read();
    expect(decoder.decode(second.value)).toBe('second');
    expect((await reader.read()).done).toBe(true);
    expect(await readStream(renderToStream(['x', Promise.resolve('y')]))).toBe('xy');
  });

  test('stream rejects async nodes failing inside promises', async () => {
    const reader = renderToStream(Promise.reject(new Error('boom'))).getReader();
    await expect(reader.read()).rejects.toThrow('boom');
  });
});

describe('document wrappers', () => {
  test('wrapInDocument and documentStreamParts share one document shape', () => {
    const options = {
      lang: 'fr',
      title: 'Hi <x>',
      head: '<meta name="x" content="1">',
      stylesheets: ['/app.css'],
      scripts: ['/client.js', { src: '/other.js', defer: true }],
      speculationRules: { prerender: [{ source: 'list', where: { href: '/a<b' } }] },
      bodyAttrs: { class: 'app', 'data-x': true },
      body: '<main>ok</main>',
    };
    const parts = documentStreamParts(options);
    expect(parts.tail).toBe('</body></html>');
    expect(parts.head).toMatch(/^<!doctype html><html lang="fr"><head>/);
    expect(parts.head).toContain('<title>Hi &lt;x&gt;</title>');
    expect(parts.head).toContain('<meta name="x" content="1">');
    expect(parts.head).toContain('<link rel="stylesheet" href="/app.css">');
    expect(parts.head).toContain('<script src="/client.js" type="module"></script>');
    expect(parts.head).toContain('<script src="/other.js" type="module" defer></script>');
    expect(parts.head).toContain('<script type="speculationrules">');
    expect(parts.head).toContain('\\u003c');
    expect(parts.head).toContain('<body class="app" data-x="">');
    expect(wrapInDocument(options)).toBe(`${parts.head}<main>ok</main>${parts.tail}`);
  });

  test('document wrappers reject unsafe URLs', () => {
    expect(() => wrapInDocument({ stylesheets: ['javascript:alert(1)'] })).toThrowError(
      OpenElementError,
    );
    expect(() => wrapInDocument({ scripts: ['data:text/javascript,alert(1)'] })).toThrowError(
      OpenElementError,
    );
  });
});
