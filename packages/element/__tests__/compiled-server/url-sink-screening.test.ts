/**
 * ONE URL-scheme rule, every host-attribute sink (S1-02).
 *
 * The attribute serializers used to be three independent implementations —
 * the page-function element constructor (`__h`), the generated light-root host
 * writer and the generated DSD host producer — and only `__h` screened a
 * URL-carrying value. The rule now lives once in the protocol
 * (`unsafeUrlSchemeAttribute`) and the markup spelling once in
 * `serializeHostAttribute`; this guard is the consumer form: every writer
 * refuses the same script-bearing schemes with the same `OE_UNSAFE_URL_SINK`
 * code, every writer admits and escapes the same benign URLs, and the
 * framework-reserved pair channel (`data-oe-prop-seed`) still crosses the host
 * tag because the name half is each boundary's own admission.
 */
import { expect, test } from 'vitest';
import {
  unsafeStreamFrameAttribute,
  unsafeUrlSchemeAttribute,
} from '@openelement/protocol/stream-frame-policy';
import { assertSafeUrlAttribute } from '../../src/internal/compiled/leaf-runtime.ts';
import { serializeHostAttribute } from '../../src/internal/compiled/runtime/values.ts';
import { serializeGeneratedElementHtml } from '../../src/internal/compiled/generated-element/dsd-ssr.ts';
import { serializeLightGeneratedHost } from '../../src/internal/compiled/server/light-root-serialization.ts';
import { __h } from '../../src/server.ts';

/** Schemes the shared protocol predicate refuses, with its escape forms. */
const HOSTILE_URLS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' javascript:alert(1)',
  'jav&#x0A;ascript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>',
];

/** Values the same predicate admits (relative, fragment, http, mailto). */
const SAFE_URLS = [
  '/docs/intro',
  '#main',
  'https://example.test/x?a=1',
  'mailto:team@example.test',
];

const URL_ATTRIBUTES = ['href', 'src', 'action', 'formaction'];

/** One host-tag writer: name equals the writer under test. */
const HOST_WRITERS = [
  {
    name: 'page-function element constructor (__h)',
    write: (name: string, value: string) => __h('div', { [name]: value }),
  },
  {
    name: 'generated light-root host writer',
    write: (name: string, value: string) =>
      serializeLightGeneratedHost('x-card', '<p>light</p>', [[name, value]]),
  },
  {
    name: 'generated DSD host producer',
    write: (name: string, value: string) =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'open',
        content: '<p>shadow</p>',
        attributes: [[name, value]],
      }),
  },
] as const;

test('the URL-scheme predicate is the one judgment every sink consumes', () => {
  for (const name of URL_ATTRIBUTES) {
    for (const url of HOSTILE_URLS) {
      expect(unsafeUrlSchemeAttribute(name, url), name).toBe(true);
      // The full frame policy composes this value half (name half + URL half).
      expect(unsafeStreamFrameAttribute(name, url), name).toBe(true);
    }
    for (const url of SAFE_URLS) {
      expect(unsafeUrlSchemeAttribute(name, url), name).toBe(false);
      expect(unsafeStreamFrameAttribute(name, url), name).toBe(false);
    }
  }
  // A non-URL attribute name carries no scheme judgment: the predicate is the
  // value half only, and each boundary's own name channel stays separate.
  expect(unsafeUrlSchemeAttribute('title', 'javascript:alert(1)')).toBe(false);
});

test('every host-tag writer refuses an unsafe URL with the same coded failure', () => {
  const expected = expect.objectContaining({ code: 'OE_UNSAFE_URL_SINK' });
  for (const writer of HOST_WRITERS) {
    for (const name of URL_ATTRIBUTES) {
      for (const url of HOSTILE_URLS) {
        expect(() => writer.write(name, url), `${writer.name} ${name}`).toThrow(expected);
      }
    }
  }
  // The live-DOM write guard and the shared serializer raise the same identity.
  for (const name of URL_ATTRIBUTES) {
    for (const url of HOSTILE_URLS) {
      expect(() => assertSafeUrlAttribute(name, url), name).toThrow(expected);
      expect(() => serializeHostAttribute(name, url), name).toThrow(expected);
    }
  }
});

test('every host-tag writer admits the same benign URLs, escaped', () => {
  for (const writer of HOST_WRITERS) {
    for (const name of URL_ATTRIBUTES) {
      for (const url of SAFE_URLS) {
        expect(writer.write(name, url), `${writer.name} ${name}`).toContain(`${name}="${url}"`);
      }
    }
  }
});

test('the serializer escapes and keeps the framework-reserved pair channel crossing', () => {
  // One escape table for every writer: markup-significant characters never
  // leave an attribute value.
  expect(serializeHostAttribute('data-note', 'a"b<c>&d')).toBe(
    ' data-note="a&quot;b&lt;c&gt;&amp;d"',
  );
  // The URL screen is the VALUE half only: the generated host pair channel
  // legitimately carries the shell's `data-oe-prop-seed` pair (written by the
  // seeder, never authored) across the host tag, so this writer must not apply
  // the name half of `unsafeStreamFrameAttribute` to every pair.
  const seeded = serializeGeneratedElementHtml({
    tag: 'x-card',
    root: 'open',
    content: '<p>seeded</p>',
    attributes: [['data-oe-prop-seed', '{"items":[1,2]}']],
  });
  expect(seeded).toContain('data-oe-prop-seed="{&quot;items&quot;:[1,2]}"');
});
