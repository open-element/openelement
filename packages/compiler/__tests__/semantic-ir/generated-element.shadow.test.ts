/**
 * M09-shadow — generated-element root / DSD / slot evidence (LOCAL, Chromium).
 *
 * This slice extends the M09-0 shell with the compiler-private `root`
 * (`light | shadow-open | shadow-closed`) and `delegatesFocus` descriptor
 * facts. It deliberately carries NO styles: the style consumer is the next
 * slice and is not claimed here.
 *
 * The browser evidence uses the HTML parser's declarative-shadow-root path
 * (`Element.setHTMLUnsafe` on a container, then upgrade on insertion). A
 * `template[shadowrootmode]` written with `innerHTML` is the explicit negative
 * control: Chromium does not adopt it, so the shell must fail closed instead
 * of creating a second tree.
 *
 * Asserted facts:
 * - open DSD takeover with native named slot, node identity, and zero
 *   claim-period mutations;
 * - closed DSD takeover through `ElementInternals.shadowRoot`, with zero
 *   mount, retained light children and identity (the closed root is held by
 *   the probe recipe wrapper, never exposed by a shell getter);
 * - `delegatesFocus` is passed to `attachShadow` and matches an existing DSD
 *   root fact;
 * - open/closed CSR creation, disconnect/reconnect with the same root and
 *   node identity, and updates after reconnect;
 * - root-mode, root-option, attach-shadow, DSD-not-adopted and
 *   closed-internals-unreachable failures are coded and leave the existing
 *   content untouched (mismatch does not clear);
 * - `dispose(true)` removes only owned nodes; host light children and foreign
 *   shadow children stay; the root is retained;
 * - a multi-root static directory claim works with a real ShadowRoot parent,
 *   while a bare `DocumentFragment` is still refused; the claim parent rule
 *   validates the host and its HTML ancestors;
 * - the generated bundle's RENDERED module graph never reaches the old
 *   server/executor or the server-side DSD serializer. Since M09-2a the
 *   generated element's one internal entry also re-exports the browser-safe DSD
 *   host producer, so `internal/compiled/dsd.ts` is in the PARSE graph while
 *   staying out of the shipped chunk when nothing calls the producer.
 *
 * This is one Chromium engine (147) and LOCAL evidence. It is not M09 exit,
 * not the M13 matrix, not the style consumer, not forms, and not author API.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  serializeDsdAttributes,
  serializeShadowTemplate,
  type CompiledDsdOptions,
} from '../../../element/src/internal/compiled/dsd.ts';
import { serializeGeneratedElementHtml } from '../../../element/src/internal/compiled/generated-element/dsd-ssr.ts';
import { serializeStyleLinks } from '../../../element/src/internal/compiled/style-link-tags.ts';
import {
  SETUPSUITE_TIMEOUT,
  captureError,
  legalDsdOptions,
  setupSuite,
  teardownSuite,
} from './generated-element.shadow-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('canonical DSD spelling leaf', () => {
  test('emits the exact canonical template bytes and no style element', () => {
    expect(serializeShadowTemplate('open', '<p>x</p>')).toBe(
      '<template shadowrootmode="open"><p>x</p></template>',
    );
    expect(serializeShadowTemplate('open', '<p>x</p>', { delegatesFocus: true })).toBe(
      '<template shadowrootmode="open" shadowrootdelegatesfocus><p>x</p></template>',
    );
    expect(serializeShadowTemplate('closed', '<p>x</p>')).toBe(
      '<template shadowrootmode="closed"><p>x</p></template>',
    );
    expect(serializeShadowTemplate('open', '')).not.toContain('<style');
    expect(serializeShadowTemplate('open', '')).not.toContain('<link');
  });

  test('keeps the canonical DSD option spellings and validation', () => {
    expect(serializeDsdAttributes(undefined)).toBe('');
    expect(
      serializeDsdAttributes({
        delegatesFocus: true,
        clonable: true,
        serializable: true,
        slotAssignment: 'manual',
        customElementRegistry: true,
      }),
    ).toBe(
      ' shadowrootdelegatesfocus shadowrootclonable shadowrootserializable shadowrootslotassignment="manual" shadowrootcustomelementregistry',
    );
    expect(() => serializeDsdAttributes({ delegatesFocus: 'yes' as unknown as boolean })).toThrow();
    expect(() =>
      serializeDsdAttributes({ slotAssignment: 'auto' as unknown as 'manual' }),
    ).toThrow();
    expect(() => serializeShadowTemplate('manual' as unknown as 'open', '')).toThrow();
  });

  test('generated shadow hosts apply every legal DSD option and keep light children after the template', () => {
    const tag = 'oe-dsd-wire';
    const content = '<p class="card">body &amp; text</p>';
    const styleLinks = ['/assets/a.css', 'https://cdn.example/b.css'];
    const lightChildren = '<b slot="title">light</b>';
    for (const root of ['open', 'closed'] as const) {
      for (const dsd of legalDsdOptions()) {
        const template = serializeShadowTemplate(
          root,
          `${serializeStyleLinks(styleLinks)}${content}`,
          dsd,
        );
        expect(
          serializeGeneratedElementHtml({ tag, root, content, lightChildren, dsd, styleLinks }),
          `${root} ${JSON.stringify(dsd)}`,
        ).toBe(`<${tag}>${template}${lightChildren}</${tag}>`);
      }
    }
  });

  test('invalid DSD options keep the same coded failure through the generated host writer', () => {
    const invalidOptions: CompiledDsdOptions[] = [
      { delegatesFocus: 'yes' as unknown as boolean },
      { clonable: 1 as unknown as boolean },
      { serializable: null as unknown as boolean },
      { customElementRegistry: 'true' as unknown as boolean },
      { slotAssignment: 'auto' as unknown as 'manual' },
    ];
    for (const options of invalidOptions) {
      const direct = captureError(() => serializeDsdAttributes(options));
      expect(direct, JSON.stringify(options)).not.toBeNull();
      expect(captureError(() => serializeShadowTemplate('open', '', options))).toEqual(direct);
      expect(
        captureError(() =>
          serializeGeneratedElementHtml({
            tag: 'oe-dsd-invalid',
            root: 'open',
            content: '',
            dsd: options,
          }),
        ),
      ).toEqual(direct);
    }
    expect(captureError(() => serializeShadowTemplate('manual' as unknown as 'open', ''))).toEqual({
      name: 'CompiledProgramValidationError',
      code: 'OPEN_ELEMENT_COMPILED_PROGRAM_INVALID',
      path: 'shadowRootMode',
      message:
        '[compiled-program] shadowRootMode: DSD root mode must be "open" or "closed", got "manual"',
    });
  });
});
