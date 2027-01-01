import { expect, test } from 'vitest';
import { Fragment, jsx, jsxs, renderMdxToHtml } from '../src/content/mdx-jsx-runtime.js';

test('untrusted objects cannot forge the private raw HTML marker', () => {
  const forged = {
    [Symbol.for('oros.mdx.rawHtml')]: '<img src=x onerror=alert(1)>',
    toString: () => '<img src=x onerror=alert(1)>',
  };
  expect(renderMdxToHtml(forged)).toBe('&lt;img src=x onerror=alert(1)&gt;');
  expect(renderMdxToHtml(jsx('div', { children: forged }))).not.toContain('<img');
  expect(renderMdxToHtml(jsx(() => forged, {}))).not.toContain('<img');
});

test('forbidden and malformed element names fail closed', () => {
  for (const tag of [
    'script',
    'style',
    'iframe',
    'object',
    'embed',
    'base',
    'meta',
    'link',
    'template',
  ]) {
    expect(() => jsx(tag, { children: 'alert(1)' }), tag).toThrow(/unsafe document element/);
  }
  for (const tag of ['SCRIPT', 'div onclick=alert(1)', 'x y', 'p>', '<img', '2fa']) {
    expect(() => jsx(tag, {}), tag).toThrow(/unsafe document element/);
  }
  // Ordinary elements and custom elements remain admissible.
  expect(renderMdxToHtml(jsx('p', { children: 'Hello' }))).toBe('<p>Hello</p>');
  expect(renderMdxToHtml(jsx('my-counter', { children: '0' }))).toBe('<my-counter>0</my-counter>');
  expect(renderMdxToHtml(jsx('input', { disabled: true }))).toBe('<input disabled>');
});

test('event-handler, sink and attribute-breakout names fail closed', () => {
  for (const name of [
    'onclick',
    'onerror',
    'onload',
    'onfocus',
    'onClick',
    'onMouseEnter',
    'srcdoc',
    'innerHTML',
    'outerHTML',
    'innerhtml',
    'outerhtml',
    'bad"name',
    "bad'name",
    'bad>name',
    'bad/name',
    'bad name',
    'bad\tname',
    'bad\nname',
  ]) {
    expect(() => jsx('div', { [name]: 'x' }), name).toThrow(/unsafe document attribute/);
  }
});

test('unsafe URL schemes are rejected after entity and control obfuscation', () => {
  const attributes = [
    'href',
    'src',
    'action',
    'formaction',
    'xlink:href',
    'poster',
    'cite',
    'data',
  ];
  const payloads = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'javascript&#58;alert(1)',
    'javascript&colon;alert(1)',
    '&#106;avascript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
  ];
  for (const name of attributes) {
    for (const value of payloads) {
      expect(() => jsx('a', { [name]: value }), name + ': ' + value).toThrow(
        /unsafe URL in document attribute/,
      );
    }
  }
  expect(() => jsx('img', { src: 'https://example.test/image.png', alt: 'Example' })).not.toThrow();
  expect(() => jsx('a', { href: '/guide#section' })).not.toThrow();
});

test('safe MDX output escapes children and serializes supported props', () => {
  const html = renderMdxToHtml(
    jsx(Fragment, {
      children: [
        jsx('h2', { id: 'intro', children: 'Intro & <script>' }),
        jsx('a', {
          className: 'link',
          htmlFor: 'field',
          href: '/guide',
          'aria-label': 'Guide',
          'data-x': '1',
          style: { color: 'red', fontSize: '1rem' },
          children: 'Read',
        }),
        jsxs('ul', { children: [jsx('li', { children: 'One' }), jsx('li', { children: 'Two' })] }),
      ],
    }),
  );
  expect(html).toContain('<h2 id="intro">Intro &amp; &lt;script&gt;</h2>');
  expect(html).toContain(
    '<a class="link" for="field" href="/guide" aria-label="Guide" data-x="1" style="color:red;font-size:1rem">Read</a>',
  );
  expect(html).toContain('<ul><li>One</li><li>Two</li></ul>');
  expect(html).not.toContain('<script>');
  expect(renderMdxToHtml(jsx(() => jsx('p', { children: 'server' }), {}))).toContain(
    '<p>server</p>',
  );
});
