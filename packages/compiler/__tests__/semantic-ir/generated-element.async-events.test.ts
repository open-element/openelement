import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const SITE = { tag: 'async-event-proof' };
const FILE = 'app/islands/async-event-proof.tsx';
const SIDECAR = `import { onError } from '@openelement/element';
export const openElement = { root: 'shadow' };`;

function compileWith(sidecar: string, body: string) {
  return compileGeneratedElementIfAdmitted(
    `${sidecar}\nexport default function Listener() {\n${body}\n}\n`,
    FILE,
    { site: SITE },
  );
}

function compile(body: string) {
  return compileWith(SIDECAR, body);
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

test('an async function declaration can be hoisted into a listener, including after a straight-line return', () => {
  expect(
    compile(`
return <button onClick={named}>hold</button>;
async function named() { await Promise.resolve(); }
`)?.ssrHostExport,
  ).toBe('Listener__ssrHost');
});

test('a legacy defineIslandConfig sidecar keeps async listener hoisting', () => {
  const legacySidecar = `import { defineIslandConfig } from '@openelement/router';
import { onError } from '@openelement/element';
export const openElement = defineIslandConfig({ root: 'shadow' });`;
  expect(
    compileWith(
      legacySidecar,
      `
return <button onClick={named}>hold</button>;
async function named() { await Promise.resolve(); }
`,
    )?.ssrHostExport,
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

test('native event bodies can fetch without exposing fetch to setup or SSR', () => {
  const refresh = "const refresh = async () => { await fetch('/api/review'); };";
  const button = 'return <button onClick={refresh}>refresh</button>;';
  expect(compile(refresh + button)?.code).toMatch(/await\s+fetch\s*\(/);
  expect(compile('const fetch = () => 42;' + refresh + button)?.code).toContain('const fetch =');
  for (const local of [
    "function refresh() { fetch('/api/review'); }",
    "const refresh = () => fetch('/api/review');",
  ]) {
    const code = compile('onError(() => {});' + local + button)?.code;
    expect(code).toMatch(/fetch\s*\(/);
    expect(code).toContain('guardUpdate((event) =>');
    expect(() => compile(local + 'refresh();' + button)).toThrow();
  }
  for (const body of [
    refresh + "const response = fetch('/setup');" + button,
    "return <p>{fetch('/ssr')}</p>;",
    "return <button onClick={fetch('/attach')} />;",
    "return <button ref={() => fetch('/ref')} />;",
    "return <button onClick={() => (() => fetch('/nested'))()} />;",
  ])
    expect(() => compile(body)).toThrow(/OEIR_UNRESOLVED_BINDING.*fetch/);
});

test('CustomEvent resolves only in native listener bodies and respects local bindings', () => {
  const send =
    "event.currentTarget.dispatchEvent(new CustomEvent('change', {detail: 1, bubbles: true, composed: true}))";
  const button = 'return <button onClick={notify}>send</button>;';
  for (const body of [
    'return <button onClick={event => ' + send + '}>send</button>;',
    'function notify(event) { ' + send + '; }' + button,
    'const notify = async event => { await Promise.resolve(); ' + send + '; };' + button,
  ])
    expect(compile(body)?.code).toMatch(/new\s+CustomEvent\s*\(/);
  expect(
    compile('const CustomEvent = () => 42; return <button onClick={() => CustomEvent()}/>;')?.code,
  ).toContain('const CustomEvent =');
  for (const body of [
    'const notify = event => ' + send + '; const ctor = CustomEvent;' + button,
    'return <p>{CustomEvent.name}</p>;',
    'return <button onClick={new CustomEvent("early")} />;',
    'return <button ref={() => new CustomEvent("ref")} />;',
    'return <button onClick={() => (() => new CustomEvent("nested"))()} />;',
    'const notify = event => ' + send + '; notify(null);' + button,
  ])
    expect(() => compile(body)).toThrow(/OEIR_UNRESOLVED_BINDING.*CustomEvent/);
});
