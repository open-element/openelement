/**
 * B4-04/B4-12b — Layer-2 `defineElement` live component modules in the
 * component-package producer: explicit public tags, reflection, staged CSS
 * rewriting and the zero-config unified source path.
 */
import { afterAll, expect, test } from 'vitest';
import { buildComponentPackage, COMPONENT_PACKAGE_BUILD_DIAGNOSTIC } from '../../src/package.ts';
import {
  cleanupLibraries,
  createLibrary,
  expectBuildError,
  readStaged,
  withFile,
  defaultLibraryFiles,
  type LibraryFile,
} from './testlib.ts';

afterAll(() => cleanupLibraries());

function singleCounterLibrary(component: string): LibraryFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: '@acme/live-kit',
        version: '1.0.0',
        type: 'module',
        exports: { './counter': './src/counter.tsx' },
      }),
    },
    { path: 'src/counter.tsx', content: component },
    { path: 'src/counter.css', content: '.counter { color: rgb(1, 2, 3); }\n' },
  ];
}

const definedCounter = `
import { defineElement, signal } from '@openelement/element';
import './counter.css';

function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <template shadowrootmode="open">
      <button type="button" class="counter" onClick={() => count.value++}>{count.value}</button>
    </template>
  );
}

export default defineElement(Counter, {
  tag: 'acme-counter',
  hydrate: 'visible',
  props: { start: { reflect: true } },
});
`;

test('a live defineElement package module stages the element, explicit tag and reflection', () => {
  const library = createLibrary(singleCounterLibrary(definedCounter));
  const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
  expect(built.files).toContain('dist/counter.js');
  expect(built.files).toContain('dist/counter.d.ts');
  expect(built.files).toContain('styles/counter.css');
  const module = readStaged(built.packageRoot, 'dist/counter.js');
  expect(module).toContain('customElements.define("acme-counter"');
  expect(module).toMatch(/name: "start".*reflect: true/);
  expect(module).toContain('"../styles/counter.css?inline"');
  expect(module).toContain('export const __oe_component_Counter = Object.freeze({');
  expect(built.componentManifest.components[0]).toMatchObject({
    module: '@acme/live-kit/counter',
    export: 'Counter',
    entry: '__oe_component_Counter',
    styles: ['./styles/counter.css'],
  });
  expect((built.componentManifest.components[0] as Record<string, unknown>)['tag']).toBe(
    'acme-counter',
  );
  expect((built.componentManifest.components[0] as Record<string, unknown>)['hydrate']).toBe(
    'visible',
  );
});

test('a live package module without an explicit tag fails closed with a located diagnostic', () => {
  const library = createLibrary(
    singleCounterLibrary(definedCounter.replace("  tag: 'acme-counter',\n", '')),
  );
  const error = expectBuildError(
    () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.TAG_REQUIRED,
  );
  expect(error.loc).toMatchObject({ file: 'src/counter.tsx', line: expect.any(Number) });
  expect(error.reason).toContain('explicit public tag');
  expect(error.fix).toContain('tag');
  expect(error.diagnostics[0]).toMatchObject({
    code: COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.TAG_REQUIRED,
    loc: error.loc,
    reason: error.reason,
    fix: error.fix,
  });
});

test('the same zero-config Counter source builds as a live package with its deterministic tag', () => {
  const zeroConfig = `
import { signal } from '@openelement/element';
import './counter.css';

export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <div class="counter">
      <button type="button" onClick={() => count.value++}>{count.value}</button>
    </div>
  );
}
`;
  const library = createLibrary(singleCounterLibrary(zeroConfig));
  const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
  const module = readStaged(built.packageRoot, 'dist/counter.js');
  expect(module).toContain('customElements.define("oe-counter"');
  expect((built.componentManifest.components[0] as Record<string, unknown>)['tag']).toBe(
    'oe-counter',
  );
});

// A static legacy recipe package keeps its existing ABI v1 path.
test('static recipe components still build through the Beta 3 recipe lane', () => {
  const files = withFile(
    defaultLibraryFiles(),
    'src/badge.tsx',
    "import './badge.css';\nexport function Badge({ text }: { text: string }) { return <span class='badge'>{text}</span>; }\n",
  );
  const library = createLibrary(files);
  const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
  expect(built.files).toContain('dist/badge.js');
});
