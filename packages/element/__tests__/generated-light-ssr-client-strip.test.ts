import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test, vi } from 'vitest';
import { build } from 'vite';
import { createRecipe } from '../src/internal/compiled/leaf-runtime.ts';
import {
  createDirectLightElementClass,
  createGeneratedElementClass,
  createGeneratedElementClassWithFeatures,
  createGeneratedLightElementClassWithFeatures,
} from '../src/internal/compiled/generated-element/shell.ts';

const shellEntry = fileURLToPath(
  new URL('../src/internal/compiled/generated-element/shell.ts', import.meta.url),
);
const leafRuntimeEntry = fileURLToPath(
  new URL('../src/internal/compiled/leaf-runtime.ts', import.meta.url),
);

afterEach(() => {
  vi.unstubAllGlobals();
});

test('GeneratedElementShell attaches __ssr by default and omits it when OE_DOCUMENT_CLIENT_BUILD is true', () => {
  const makeDescriptor = (tag: string) => ({
    tag,
    root: 'light' as const,
    properties: [{ name: 'title', type: 'string' as const, default: 'fallback' }],
    createRecipe: (owner: Parameters<typeof createRecipe>[0]['definitionOwner']) =>
      createRecipe({ definitionOwner: owner, mount: () => [] }),
    ssrProducer: (props: unknown) =>
      `<h1>${String((props as { title?: unknown })?.title ?? '')}</h1>`,
  });

  const DefaultCtor = createGeneratedElementClass(makeDescriptor('oe-light-ssr-default')) as {
    readonly __oeTag?: string;
    readonly __ssr?: (props?: Record<string, unknown>) => { readonly content: string };
  };
  expect(DefaultCtor.__oeTag).toBe('oe-light-ssr-default');
  expect(typeof DefaultCtor.__ssr).toBe('function');
  expect(DefaultCtor.__ssr!({ title: 'server' }).content).toBe('<h1>server</h1>');

  const RowlessDefault = createGeneratedElementClassWithFeatures(
    {
      tag: 'oe-light-ssr-rowless-default',
      root: 'light',
      createRecipe: (owner) => createRecipe({ definitionOwner: owner, mount: () => [] }),
      ssrProducer: () => '<p>rowless</p>',
    },
    {},
  ) as { readonly __ssr?: () => { readonly content: string } };
  expect(typeof RowlessDefault.__ssr).toBe('function');
  expect(RowlessDefault.__ssr!().content).toBe('<p>rowless</p>');

  vi.stubGlobal('OE_DOCUMENT_CLIENT_BUILD', true);
  const ClientCtor = createGeneratedElementClass(makeDescriptor('oe-light-ssr-client')) as {
    readonly __oeTag?: string;
    readonly observedAttributes?: readonly string[];
    readonly __ssr?: unknown;
  };
  expect(ClientCtor.__oeTag).toBe('oe-light-ssr-client');
  expect(ClientCtor.observedAttributes).toEqual(['title']);
  expect('__ssr' in ClientCtor).toBe(false);
  expect(ClientCtor.__ssr).toBeUndefined();
});

test('direct light and full light factories reject focus delegation before class construction', () => {
  const createRecipe = vi.fn();
  const invalid = { tag: 'oe-light-focus', delegatesFocus: true, createRecipe };
  const expected = expect.objectContaining({
    code: 'OE_COMPILER_INVALID_SOURCE',
    phase: 'build',
    message: expect.stringContaining('delegatesFocus requires a shadow root'),
  });
  expect(() => createGeneratedLightElementClassWithFeatures(invalid, {})).toThrowError(expected);
  expect(() => createDirectLightElementClass(invalid)).toThrowError(expected);
  expect(createRecipe).not.toHaveBeenCalled();
  const Light = createDirectLightElementClass({ ...invalid, delegatesFocus: false });
  expect('delegatesFocus' in Light).toBe(false);
});

test('the light client factory refuses an existing open root before creating a recipe', () => {
  const createRecipe = vi.fn();
  const Light = createGeneratedLightElementClassWithFeatures(
    { tag: 'oe-conflict', createRecipe },
    {},
  );
  const host = new Light() as HTMLElement & {
    connectedCallback(): void;
    disconnectedCallback(): void;
  };
  const foreign = {};
  Object.defineProperty(host, 'shadowRoot', { value: foreign });
  try {
    expect(() => host.connectedCallback()).toThrowError(
      expect.objectContaining({ code: 'OEIR_SHELL_ROOT_MODE_MISMATCH', phase: 'csr' }),
    );
    expect(host.shadowRoot).toBe(foreign);
    expect(createRecipe).not.toHaveBeenCalled();
  } finally {
    host.disconnectedCallback();
  }
});

test.each([
  'createGeneratedElementClassWithFeatures',
  'createGeneratedLightElementClassWithFeatures',
])(
  '%s document client build omits light SSR helpers and the server property-only registry',
  async (factory) => {
    const root = await mkdtemp(join(tmpdir(), 'oe-light-ssr-strip-'));
    try {
      const input = join(root, 'entry.ts');
      await writeFile(
        input,
        `
import { createRecipe } from ${JSON.stringify(leafRuntimeEntry)};
import {
  ${factory} as createClass,
  generatedElementProperties,
} from ${JSON.stringify(shellEntry)};

export const RowlessLight = createClass(
  {
    tag: 'oe-strip-rowless',
    root: 'light',
    createRecipe: (owner) => createRecipe({ definitionOwner: owner, mount: () => [] }),
    ssrProducer: () => '<p>ssr</p>',
  },
  {},
);

export const PropsLight = createClass(
  {
    tag: 'oe-strip-props',
    root: 'light',
    properties: [
      { name: 'label', type: 'string', default: '' },
      { name: 'detail', type: 'string', attribute: null, default: '' },
    ],
    createRecipe: (owner) => createRecipe({ definitionOwner: owner, mount: () => [] }),
    ssrProducer: (props) => String(props.label),
  },
  { properties: generatedElementProperties },
);
`,
      );

      const bundleWith = async (define?: Record<string, string>): Promise<string> => {
        const output = await build({
          configFile: false,
          root,
          logLevel: 'silent',
          ...(define === undefined ? {} : { define }),
          build: {
            write: false,
            minify: false,
            rollupOptions: { input, preserveEntrySignatures: 'strict', output: { format: 'esm' } },
          },
        });
        const results = Array.isArray(output) ? output : [output];
        return results
          .flatMap((result) => result.output)
          .filter((file) => file.type === 'chunk')
          .map((file) => file.code)
          .join('\n');
      };

      const clientCode = await bundleWith({ OE_DOCUMENT_CLIENT_BUILD: 'true' });
      expect(clientCode).toContain('light root descriptor found an existing shadow root');
      if (factory === 'createGeneratedLightElementClassWithFeatures') {
        expect(clientCode).not.toContain('OEIR_SHELL_CLOSED_ROOT_UNREACHABLE');
        expect(clientCode).not.toContain('OEIR_SHELL_ATTACH_SHADOW_FAILED');
      } else {
        expect(clientCode).toContain('OEIR_SHELL_CLOSED_ROOT_UNREACHABLE');
        expect(clientCode).toContain('OEIR_SHELL_ATTACH_SHADOW_FAILED');
      }
      expect(clientCode).not.toContain('lightSsrProducerWithoutRows');
      expect(clientCode).not.toContain('lightSsrProducer');
      expect(clientCode).not.toContain('seedGeneratedElementHostProperties');
      expect(clientCode).not.toContain('seedGeneratedElementHostPropertiesWithoutRows');
      expect(clientCode).not.toContain('ssrPropertyOnlyNames');

      const controlCode = await bundleWith();
      expect(controlCode).toContain('lightSsrProducerWithoutRows');
      expect(controlCode).toContain('lightSsrProducer');
      expect(controlCode).toContain('ssrPropertyOnlyNames.set(');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);
