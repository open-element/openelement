import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test, vi } from 'vitest';
import { build } from 'vite';
import { createRecipe } from '../src/internal/compiled/leaf-runtime.ts';
import {
  createGeneratedElementClass,
  createGeneratedElementClassWithFeatures,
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

test('document client build omits light SSR helpers and the server property-only registry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-light-ssr-strip-'));
  try {
    const input = join(root, 'entry.ts');
    await writeFile(
      input,
      `
import { createRecipe } from ${JSON.stringify(leafRuntimeEntry)};
import {
  createGeneratedElementClassWithFeatures,
  generatedElementProperties,
} from ${JSON.stringify(shellEntry)};

export const RowlessLight = createGeneratedElementClassWithFeatures(
  {
    tag: 'oe-strip-rowless',
    root: 'light',
    createRecipe: (owner) => createRecipe({ definitionOwner: owner, mount: () => [] }),
    ssrProducer: () => '<p>ssr</p>',
  },
  {},
);

export const PropsLight = createGeneratedElementClassWithFeatures(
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
}, 60_000);
