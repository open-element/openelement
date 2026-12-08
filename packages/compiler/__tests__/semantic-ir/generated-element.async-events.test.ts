import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const SITE = { tag: 'async-event-proof' };
const FILE = 'app/islands/async-event-proof.tsx';
const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
import { onError } from '@openelement/element';
export const openElement = defineIslandConfig({ root: 'shadow' });`;

function compile(body: string) {
  return compileGeneratedElementIfAdmitted(
    `${SIDECAR}\nexport default function Listener() {\n${body}\n}\n`,
    FILE,
    { site: SITE },
  );
}

test.each([
  [
    'an async JSX ref',
    'return <button ref={async () => { await Promise.resolve(); }}>hold</button>;',
  ],
  [
    'a synchronous callback within an async handler',
    'return <button onClick={async () => { (() => { await Promise.resolve(); })(); }}>hold</button>;',
  ],
  [
    'an async callback read by a setup expression',
    'const named = async () => { await Promise.resolve(); };\nconst entered = named();\nreturn <button onClick={named}>{String(entered)}</button>;',
  ],
  [
    'an async callback handed to another component as a property',
    'const named = async () => { await Promise.resolve(); };\nreturn <SomeComponent onClick={named} />;',
  ],
  [
    'a same-named synchronous event parameter',
    'const named = async () => { await Promise.resolve(); };\nreturn <button onClick={(named) => named}>hold</button>;',
  ],
])('await stays refused in %s', (_label, body) => {
  expect(() => compile(body)).toThrow(
    expect.objectContaining({
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'OEC9043',
          message: expect.stringContaining('OEIR_AWAIT_OUTSIDE_ASYNC'),
        }),
      ]),
    }),
  );
});

test('existing synchronous native listener bytes are stable with and without a boundary', () => {
  const handler =
    'return <button onClick={() => globalThis.dispatchEvent(new globalThis.Event("sync"))}>sync</button>;';
  const boundary = 'onError(({ error }) => globalThis.console.error(error));\n';
  const digest = (body: string) => createHash('sha256').update(compile(body)!.code).digest('hex');
  // S1-05 intentionally changed the emitted claim bytes: the shadow claim's
  // borrowed marked-link prefix walk now calls the leaf-runtime predicate
  // `isMarkedStyleLinkNode` instead of spelling the shape inline. These digests
  // pin that intentional bytes state; they red on any further accidental drift
  // (the two values still differ ONLY by the boundary's setup bytes).
  expect(digest(handler)).toBe('d18fbee99d5110352427d83b4581c84aa75387a8de92cd3f3fb41e2a3297023b');
  expect(digest(boundary + handler)).toBe(
    'eec5b1ff99ea05a3e1c545ac973b24c12e078a13cfa2bfd036e3e6093c189d0e',
  );
});

test('an async function declaration can be hoisted into a listener, including after a straight-line return', () => {
  expect(
    compile(`
return <button onClick={named}>hold</button>;
async function named() { await Promise.resolve(); }
`)?.ssrHostExport,
  ).toBe('Listener__ssrHost');
});

test('a function declaration used in setup keeps the ordinary statement refusal', () => {
  expect(() =>
    compile(`
async function named() { await Promise.resolve(); }
const entered = named();
return <button onClick={named}>{String(entered)}</button>;
`),
  ).toThrow(
    expect.objectContaining({
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'OEC9041',
          message: expect.stringContaining('FunctionDeclaration'),
        }),
      ]),
    }),
  );
});

test('an intrinsic tag matching the listener binding name is not a read of the function', () => {
  expect(
    compile(`
const button = async () => { await Promise.resolve(); };
return <button onClick={button}>hold</button>;
`)?.ssrHostExport,
  ).toBe('Listener__ssrHost');
});
