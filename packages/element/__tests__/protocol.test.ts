import { describe, expect, test } from 'vitest';
import {
  BLOCKED_HTTP_EQUIV,
  STYLE_LINK_MARKER_ATTR,
  URL_SINK_ATTRIBUTES,
  VOID_TAGS,
  escapeAttr,
  escapeAttrValue,
  escapeHtml,
  formatMarkedStyleLinkTag,
  isEventHandlerAttrName,
  isForbiddenPropKey,
  isSafeAttributeName,
  isUnsafeUrlValue,
} from '@openelement/protocol/security';
import {
  ACTIVATE_ATTR,
  HYDRATE_STRATEGIES,
  MEDIA_ATTR,
  PROP_SEED_ATTR,
  SSR_LIGHT_ATTR,
  camelToKebab,
  isValidCustomElementTag,
  kebabToCamel,
  safeParsePropSeed,
} from '@openelement/protocol/island';
import {
  OpenElementError,
  formatError,
  type ErrorTelemetryHook,
} from '@openelement/protocol/errors';

describe('protocol security', () => {
  test('exports the canonical constants', () => {
    expect([...VOID_TAGS]).toEqual([
      'area',
      'base',
      'br',
      'col',
      'embed',
      'hr',
      'img',
      'input',
      'link',
      'meta',
      'param',
      'source',
      'track',
      'wbr',
    ]);
    expect(URL_SINK_ATTRIBUTES.has('xlink:href')).toBe(true);
    expect(BLOCKED_HTTP_EQUIV.has('refresh')).toBe(true);
    expect(STYLE_LINK_MARKER_ATTR).toBe('data-oe-static-styles');
    expect(HYDRATE_STRATEGIES).toEqual([
      'load',
      'idle',
      'visible',
      'interaction',
      'media',
      'only',
      'none',
    ]);
    expect([PROP_SEED_ATTR, SSR_LIGHT_ATTR, ACTIVATE_ATTR, MEDIA_ATTR]).toEqual([
      'data-oe-props',
      'data-oe-ssr',
      'data-oe-activate',
      'data-oe-media',
    ]);
  });

  test('isUnsafeUrlValue rejects schemes through whitespace, controls, case and encoding', () => {
    for (const value of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      '  javascript:alert(1)',
      '\u0000javascript:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      '%6aavascript:alert(1)',
      '%20%6aavascript:alert(1)',
    ]) {
      expect(isUnsafeUrlValue(value), JSON.stringify(value)).toBe(true);
    }
    for (const value of [
      '',
      '/relative/path',
      './here',
      '../up',
      '#hash',
      '?next=javascript:alert(1)',
      'https://example.com/a?b=1',
      'http://example.com',
      'mailto:a@example.com',
      'tel:+1234',
      '/javascript:not-a-scheme',
    ]) {
      expect(isUnsafeUrlValue(value), JSON.stringify(value)).toBe(false);
    }
  });

  test('attribute-name predicates reject injection and event handlers', () => {
    expect(isEventHandlerAttrName('onclick')).toBe(true);
    expect(isEventHandlerAttrName('onClick')).toBe(true);
    expect(isEventHandlerAttrName('ONLOAD')).toBe(true);
    expect(isEventHandlerAttrName('on')).toBe(false);
    expect(isSafeAttributeName('href')).toBe(true);
    expect(isSafeAttributeName('data-value')).toBe(true);
    expect(isSafeAttributeName('aria-label')).toBe(true);
    expect(isSafeAttributeName('xlink:href')).toBe(true);
    for (const bad of [
      '',
      'a b',
      'a"b',
      "a'b",
      'a=b',
      '<a',
      'a>',
      'a/b',
      'a\nb',
      'onclick',
      'onClick',
    ]) {
      expect(isSafeAttributeName(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  test('escaping and marked style links', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(escapeHtml('plain')).toBe('plain');
    expect(escapeAttr(`&"<>'`)).toBe(`&amp;&quot;&lt;&gt;'`);
    expect(escapeAttrValue('a&b')).toBe('a&amp;b');
    expect(formatMarkedStyleLinkTag('/a.css')).toBe(
      '<link rel="stylesheet" href="/a.css" data-oe-static-styles>',
    );
    expect(() => formatMarkedStyleLinkTag('javascript:alert(1)')).toThrowError(OpenElementError);
    try {
      formatMarkedStyleLinkTag('data:text/css,body{}');
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(OpenElementError);
      expect((error as OpenElementError).code).toBe('OE_UNSAFE_URL_SINK');
    }
  });

  test('forbidden prop keys and prop seed sanitization', () => {
    expect(isForbiddenPropKey('__proto__')).toBe(true);
    expect(isForbiddenPropKey('constructor')).toBe(true);
    expect(isForbiddenPropKey('prototype')).toBe(true);
    expect(isForbiddenPropKey('start')).toBe(false);
    const clean = safeParsePropSeed(
      '{"start":3,"nested":{"ok":true,"__proto__":{"polluted":true},"constructor":1},"list":[{"prototype":2,"x":1}],"__proto__":{"x":9}}',
    );
    expect(clean).toEqual({ start: 3, nested: { ok: true }, list: [{ x: 1 }] });
    expect(Object.prototype.hasOwnProperty.call(clean, '__proto__')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(safeParsePropSeed('not json')).toEqual({});
    expect(safeParsePropSeed('[1,2]')).toEqual({});
    expect(safeParsePropSeed('null')).toEqual({});
    const deep = { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: 1 } } } } } } } } } };
    const bound = safeParsePropSeed(JSON.stringify(deep), 3);
    expect((bound as { a?: { b?: { c?: unknown } } }).a?.b?.c).toBeNull();
  });
});

describe('protocol island helpers', () => {
  test('isValidCustomElementTag follows the custom element grammar', () => {
    for (const tag of ['my-counter', 'x-1', 'a-b', 'x-é', 'font-face-x']) {
      expect(isValidCustomElementTag(tag), tag).toBe(true);
    }
    for (const tag of [
      '',
      'div',
      'My-counter',
      'my_tag',
      '1-x',
      'x- bad',
      'annotation-xml',
      'color-profile',
      'font-face',
      'font-face-src',
      'font-face-uri',
      'font-face-format',
      'font-face-name',
      'missing-glyph',
    ]) {
      expect(isValidCustomElementTag(tag), tag).toBe(false);
    }
  });

  test('camel/kebab conversions are linear and round-trip', () => {
    expect(camelToKebab('fooBar')).toBe('foo-bar');
    expect(camelToKebab('MyCounter')).toBe('my-counter');
    expect(camelToKebab('already-kebab')).toBe('already-kebab');
    expect(kebabToCamel('my-counter')).toBe('myCounter');
    expect(kebabToCamel('start_value')).toBe('start_value');
    expect(kebabToCamel('x-1')).toBe('x1');
    expect(camelToKebab(kebabToCamel('start-value'))).toBe('start-value');
  });
});

describe('protocol errors', () => {
  test('OpenElementError carries diagnostics and cause', () => {
    const cause = new Error('inner');
    const error = new OpenElementError('OE_TEST', 'broke', {
      cause,
      loc: { file: 'a.ts', line: 2, column: 3 },
      reason: 'because',
      fix: 'do this',
      diagnostics: [
        { code: 'D1', message: 'diag', severity: 'warning', loc: { line: 1, column: 1 } },
      ],
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('OpenElementError');
    expect(error.code).toBe('OE_TEST');
    expect(error.cause).toBe(cause);
    expect(error.loc).toEqual({ file: 'a.ts', line: 2, column: 3 });
    expect(error.reason).toBe('because');
    expect(error.fix).toBe('do this');
    expect(error.diagnostics).toHaveLength(1);
    const text = formatError(error);
    expect(text).toContain('OE_TEST');
    expect(text).toContain('broke');
    expect(text).toContain('because');
    expect(text).toContain('do this');
    expect(formatError(new Error('plain'))).toBe('plain');
    expect(formatError('text')).toBe('text');
    const hook: ErrorTelemetryHook = () => {};
    expect(typeof hook).toBe('function');
  });
});
