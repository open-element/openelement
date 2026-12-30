/**
 * M09-2a — the host-level DSD producer (`generated-element/dsd-ssr.ts`).
 *
 * The generated `<Name>__ssr` stays content-only; this leaf is the ONE place
 * that closes the content, the descriptor root and the host tag into the
 * artifact the browser parser adopts. The proof here is byte-level and
 * browser-free:
 *
 * - the exact host shape for a shadow root — host tag, canonical template, then
 *   light children AFTER the template — and the light-root shape with no
 *   template;
 * - the typed DSD options reach the template through the ONE spelling
 *   (`dsd.ts` `serializeDsdAttributes` / `serializeShadowTemplate`), and an
 *   unrequested option is absent;
 * - a light root refuses light children (they are projections into its own
 *   slots, never appendages) exactly like the class serializer;
 * - attributes are `[name, value]` string pairs only: the canonical
 *   safe-attribute predicate refuses an unsafe name, duplicates are refused
 *   case-insensitively, a non-string value is refused instead of guessed, and
 *   every value is emitted through the ONE host-attribute serializer
 *   (`serializeHostAttribute`: one escape table + one URL-scheme screen, S1-02);
 * - no inline `<style>`, no raw-markup prefix, and no second DSD spelling in the
 *   emitted bytes; the typed `styleLinks` channel (M09-2e / #1803) declares the
 *   canonical marked links inside a shadow template and is refused on a light
 *   root or with an invalid href;
 * - the producer never imports the server serializer: the source imports only
 *   the browser-safe leaf set.
 *
 * Node-only, LOCAL. Not a browser, not SSR→claim, not the M09-2a vertical (that
 * one parses these bytes in Chromium).
 */

import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { escapeAttrValue } from '../src/internal/core/html-escape.ts';
import { serializeGeneratedElementHtml } from '../src/internal/compiled/generated-element/dsd-ssr.ts';
import { serializeShadowTemplate } from '../src/internal/compiled/dsd.ts';
import { CompiledProgramValidationError } from '../src/internal/compiled/runtime/values.ts';

const CONTENT = '<p id="panel">hello</p>';

function refusal(run: () => unknown): CompiledProgramValidationError {
  try {
    run();
  } catch (error) {
    if (error instanceof CompiledProgramValidationError) return error;
    throw error;
  }
  throw new Error('expected the DSD host producer to refuse the request');
}

test('an open shadow root produces the host tag, the canonical template and light children last', () => {
  expect(
    serializeGeneratedElementHtml({
      tag: 'profile-card',
      root: 'open',
      content: CONTENT,
      lightChildren: '<span slot="title">T</span>',
    }),
  ).toBe(
    '<profile-card><template shadowrootmode="open"><p id="panel">hello</p></template><span slot="title">T</span></profile-card>',
  );
});

test('a closed shadow root uses the same template spelling and the same host shape', () => {
  expect(serializeGeneratedElementHtml({ tag: 'x-card', root: 'closed', content: CONTENT })).toBe(
    '<x-card><template shadowrootmode="closed"><p id="panel">hello</p></template></x-card>',
  );
});

test('a light root emits no template and refuses light children', () => {
  // The light-root OWNERSHIP marker is part of the contract, not decoration:
  // the class lane's serializer always writes it, and the claim path plus the
  // light-root CSS scope both key off it. Authored attributes stay first and the
  // marker last, so the spelling matches the class lane's byte-for-byte.
  expect(serializeGeneratedElementHtml({ tag: 'x-card', root: 'light', content: CONTENT })).toBe(
    '<x-card data-oe-light><p id="panel">hello</p></x-card>',
  );
  const error = refusal(() =>
    serializeGeneratedElementHtml({
      tag: 'x-card',
      root: 'light',
      content: CONTENT,
      lightChildren: '<span>light</span>',
    }),
  );
  expect(error.path).toBe('lightChildren');
});

test('the template bytes are the canonical serializer bytes, not a second spelling', () => {
  for (const mode of ['open', 'closed'] as const) {
    expect(serializeGeneratedElementHtml({ tag: 'x-card', root: mode, content: CONTENT })).toBe(
      `<x-card>${serializeShadowTemplate(mode, CONTENT)}</x-card>`,
    );
    expect(
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: mode,
        content: CONTENT,
        dsd: { delegatesFocus: true, slotAssignment: 'manual', clonable: true },
      }),
    ).toBe(
      `<x-card>${serializeShadowTemplate(mode, CONTENT, {
        delegatesFocus: true,
        slotAssignment: 'manual',
        clonable: true,
      })}</x-card>`,
    );
  }
});

test('a requested DSD option reaches the template and an unrequested one does not', () => {
  const html = serializeGeneratedElementHtml({
    tag: 'x-card',
    root: 'open',
    content: CONTENT,
    dsd: { delegatesFocus: true },
  });
  expect(html).toContain('<template shadowrootmode="open" shadowrootdelegatesfocus>');
  expect(html).not.toContain('shadowrootclonable');
  expect(html).not.toContain('shadowrootserializable');
  expect(html).not.toContain('shadowrootslotassignment');
  expect(html).not.toContain('shadowrootcustomelementregistry');
});

test('an invalid DSD option fails closed with the canonical identity', () => {
  const error = refusal(() =>
    serializeGeneratedElementHtml({
      tag: 'x-card',
      root: 'open',
      content: CONTENT,
      dsd: { slotAssignment: 'sideways' as 'manual' },
    }),
  );
  expect(error.path).toBe('dsd.slotAssignment');
});

test('host attributes are validated pairs escaped by the shared escaper', () => {
  const value = 'a"b<c>&d';
  expect(
    serializeGeneratedElementHtml({
      tag: 'x-card',
      root: 'open',
      content: CONTENT,
      attributes: [
        ['data-id', value],
        ['aria-label', 'label'],
      ],
    }),
  ).toBe(
    `<x-card data-id="${escapeAttrValue(value)}" aria-label="label"><template shadowrootmode="open">${CONTENT}</template></x-card>`,
  );
});

test('an unsafe attribute name, a duplicate and a non-string value are refused', () => {
  const unsafe = refusal(() =>
    serializeGeneratedElementHtml({
      tag: 'x-card',
      root: 'open',
      content: CONTENT,
      attributes: [['onclick', 'boom']],
    }),
  );
  expect(unsafe.path).toBe('attributes');
  expect(unsafe.message).toContain('unsafe attribute name');

  const duplicate = refusal(() =>
    serializeGeneratedElementHtml({
      tag: 'x-card',
      root: 'open',
      content: CONTENT,
      attributes: [
        ['data-id', 'a'],
        ['DATA-ID', 'b'],
      ],
    }),
  );
  expect(duplicate.path).toBe('attributes');
  expect(duplicate.message).toContain('duplicate attribute');

  const nonString = refusal(() =>
    serializeGeneratedElementHtml({
      tag: 'x-card',
      root: 'open',
      content: CONTENT,
      attributes: [['data-id', 7 as unknown as string]],
    }),
  );
  expect(nonString.path).toBe('attributes[0]');
});

test('an invalid root, tag and content are refused instead of guessed', () => {
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'shadow' as 'open',
        content: CONTENT,
      }),
    ).path,
  ).toBe('root');
  expect(
    refusal(() => serializeGeneratedElementHtml({ tag: '', root: 'open', content: CONTENT })).path,
  ).toBe('tag');
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'open',
        content: 7 as unknown as string,
      }),
    ).path,
  ).toBe('content');
});

test('the emitted bytes carry no style, link or raw prefix channel', () => {
  const html = serializeGeneratedElementHtml({
    tag: 'x-card',
    root: 'open',
    content: CONTENT,
    attributes: [['data-id', 'a']],
    lightChildren: '<span>slot content</span>',
  });
  expect(html).not.toContain('<style');
  expect(html).not.toContain('<link');
  expect(html.indexOf('</template>')).toBeLessThan(html.indexOf('<span>slot content</span>'));
});

test('a shadow root declares the typed styleLinks inside the canonical template', () => {
  const html = serializeGeneratedElementHtml({
    tag: 'x-card',
    root: 'open',
    content: CONTENT,
    styleLinks: ['/client/assets/abc123.css', 'https://cdn.example/x.css'],
  });
  const template = `<template shadowrootmode="open">`;
  expect(html).toContain(template);
  expect(html).toContain(
    '<link rel="stylesheet" href="/client/assets/abc123.css" data-oe-static-styles />',
  );
  expect(html).toContain(
    '<link rel="stylesheet" href="https://cdn.example/x.css" data-oe-static-styles />',
  );
  // Links are a prefix of the one content channel, before the authored bytes.
  expect(html.indexOf('<link')).toBeGreaterThan(html.indexOf(template));
  expect(html.indexOf('data-oe-static-styles />')).toBeLessThan(html.indexOf(CONTENT));
  expect(html.indexOf('</template>')).toBeLessThan(html.indexOf(CONTENT) + CONTENT.length + 1);
  // No style text is inlined by this producer.
  expect(html).not.toContain('<style');
});

test('styleLinks on a light root or with an invalid href is refused', () => {
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'light',
        content: CONTENT,
        styleLinks: ['/client/assets/abc123.css'],
      }),
    ).path,
  ).toBe('styleLinks');
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'open',
        content: CONTENT,
        styleLinks: ['javascript:alert(1)'],
      }),
    ).path,
  ).toBe('styleLinks');
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'open',
        content: CONTENT,
        styleLinks: '/client/assets/abc123.css' as unknown as readonly string[],
      }),
    ).path,
  ).toBe('styleLinks');
});

test('a standalone shadow host delivers marked inline styles with safe end-tag escaping', () => {
  const css = 'button::after { content: "</style><script>alert(1)</script>"; }';
  for (const mode of ['open', 'closed'] as const) {
    const html = serializeGeneratedElementHtml({
      tag: 'x-card',
      root: mode,
      content: CONTENT,
      inlineStyles: [css],
    });
    expect(html).toContain(`<template shadowrootmode="${mode}">`);
    expect(html).toContain('<style data-oe-static-styles>');
    expect(html).toContain('<\\/style><script>alert(1)</script>');
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).not.toContain('</style><script');
    expect(html.indexOf('<style data-oe-static-styles>')).toBeLessThan(html.indexOf(CONTENT));
  }
});

test('inlineStyles on a light root or with a non-string entry is refused', () => {
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'light',
        content: CONTENT,
        inlineStyles: ['p { color: red }'],
      }),
    ).path,
  ).toBe('inlineStyles');
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'open',
        content: CONTENT,
        inlineStyles: [42 as unknown as string],
      }),
    ).path,
  ).toBe('inlineStyles');
  expect(
    refusal(() =>
      serializeGeneratedElementHtml({
        tag: 'x-card',
        root: 'open',
        content: CONTENT,
        inlineStyles: 'p{}' as unknown as readonly string[],
      }),
    ).path,
  ).toBe('inlineStyles');
});

test('the producer leaf imports only the browser-safe set', () => {
  const source = readFileSync(
    new URL('../src/internal/compiled/generated-element/dsd-ssr.ts', import.meta.url),
    'utf8',
  );
  const specifiers = [...source.matchAll(/^import[\s\S]*?from '([^']+)';$/gm)].map(
    (match) => match[1]!,
  );
  expect(specifiers.sort()).toEqual([
    '../../core/security.ts',
    '../dsd.ts',
    '../runtime/values.ts',
    '../style-link-tags.ts',
  ]);
});
