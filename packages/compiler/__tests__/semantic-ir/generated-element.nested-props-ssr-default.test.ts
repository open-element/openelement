/**
 * RED — an element-declared property default is not applied by the `<Name>__ssr`
 * producer when the props parameter destructures a NESTED object.
 *
 * Authored shape (the packed-consumer behavioural case `nested`):
 *
 * ```tsx
 * export const openElement = { tag: "proof-counter", root: "shadow", hydrate: "only",
 *   properties: { label: { attribute: false, default: { name: "" } } } };
 * export default function Counter({ label: { name } }: { label: { name: string } }) {
 *   return <button>{name}</button>;
 * }
 * ```
 *
 * The element-declared default (`default: { name: "" }`) is materialised on the
 * CLIENT path (`generated-element/shell-properties.ts` `initializeDeclaredProperties`
 * → `materialiseDefault`), so mount/update/unmount all read `""`. The emitted
 * `<Name>__ssr` producer has no equivalent: it reads `props.label.name` straight
 * out of the record it was handed, so `Counter__ssr({})` throws
 * `Cannot read properties of undefined (reading 'name')` instead of rendering the
 * declared default.
 *
 * This test EXECUTES the emitted producer (a vite library build of the compiled
 * module, evaluated in Node) and asserts the rendered HTML — never the emitted
 * source text. The shell specifier is aliased to a DOM-free shim (the real
 * props resolver/seeders plus a stub class factory) because the module-scope
 * `createGeneratedElementClassWithFeatures(...)` call needs a browser; the
 * `<Name>__ssr` producer itself is the compiler's own emitted bytes, unchanged.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'proof-counter';
const FILE = '/proj/src/proof-counter.tsx';

const SOURCE =
  'export const openElement={tag:"proof-counter",root:"shadow",hydrate:"only",' +
  'properties:{label:{attribute:false,default:{name:""}}}};\n' +
  'export default function Counter({label:{name}}:{label:{name:string}}){ return <button>{name}</button> }\n';

/** The emitted SSR producer, as the compiled module exports it. */
interface SsrApi {
  Counter__ssr: (props?: Record<string, unknown>) => string;
}

/** The marker comments the leaf prints around a text slot, removed. */
function rendered(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

/**
 * A DOM-free stand-in for the shell specifier: the REAL declared-property
 * resolver and seeders (so a fix that routes the default through them is not
 * stubbed away) plus a stub class factory, because only a browser can build a
 * custom-element class.
 */
function writeShellShim(dir: string): void {
  const generated = join(REPO_ROOT, 'packages/element/src/internal/compiled/generated-element');
  writeFileSync(
    join(dir, 'shell-shim.ts'),
    [
      `export { resolveGeneratedElementProps } from ${JSON.stringify(join(generated, 'descriptor.ts'))};`,
      `export { seedGeneratedElementHostProperties, seedGeneratedElementHostPropertiesWithoutRows } from ${JSON.stringify(join(generated, 'shell-prop-seed.ts'))};`,
      'const stubClass = () => class {};',
      'export const createGeneratedElementClass = stubClass;',
      'export const createGeneratedElementClassWithFeatures = stubClass;',
      'export const createDirectShadowElementClassWithProjection = stubClass;',
      'export const generatedElementProperties = {};',
      'export const serializeGeneratedElementHtml = () => { throw new Error("this test renders the content-only <Name>__ssr producer, not the shadow host wrapper"); };',
      '',
    ].join('\n'),
  );
}

async function evaluateProducer(code: string): Promise<SsrApi> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-nested-props-ssr-default-'));
  try {
    writeShellShim(dir);
    writeFileSync(join(dir, 'island.js'), code);
    writeFileSync(join(dir, 'entry.ts'), "export { Counter__ssr } from './island.js';\n");
    const result = await build({
      configFile: false,
      root: dir,
      logLevel: 'silent',
      resolve: {
        alias: {
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/leaf-runtime.ts',
          ),
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(dir, 'shell-shim.ts'),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: {
          entry: join(dir, 'entry.ts'),
          formats: ['iife'],
          name: '__oeSsr',
          fileName: () => 'ssr.js',
        },
      },
    });
    const output = (
      Array.isArray(result) ? result[0]!.output : (result as { output: unknown[] }).output
    ) as Array<{ type: string; code?: string }>;
    const chunk = output.find((item) => item.type === 'chunk');
    if (chunk?.code === undefined) throw new Error('the ssr-default build produced no chunk');
    return new Function(`${chunk.code}\nreturn __oeSsr;`)() as SsrApi;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the <Name>__ssr producer applies the element-declared default for an absent nested prop', async () => {
  const compiled = compileGeneratedElementIfAdmitted(SOURCE, FILE, {
    site: { tag: TAG, root: 'shadow' },
  });
  expect(compiled, 'the generated-element lane admits this module').not.toBeNull();
  const api = await evaluateProducer(compiled!.code);

  // Regression guard: the PROVIDED path must keep rendering the supplied value.
  expect(
    rendered(api.Counter__ssr({ label: { name: 'n1' } })),
    'a supplied label still renders its own name',
  ).toBe('<button>n1</button>');

  // The defect: with the property ABSENT the producer must apply the declared
  // `default: { name: "" }` instead of throwing.
  let absent: string | undefined;
  let thrown: unknown = null;
  try {
    absent = api.Counter__ssr({});
  } catch (error) {
    thrown = error;
  }
  expect(
    thrown,
    'the __ssr producer must not throw when the declared property is absent',
  ).toBeNull();
  expect(
    rendered(absent ?? ''),
    'an absent label renders the element-declared default { name: "" }',
  ).toBe('<button></button>');
});
