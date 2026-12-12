/**
 * Generated composition page-root refusals (BL-7, #1818).
 * The successful forms share the recipe build, preview and Chromium through
 * generated-page-root-cases.ts. Every negative builds in its own app root.
 */
import { afterAll, expect, test } from 'vitest';
import { createBuildFixture, runBuild } from './composition-build-testlib.ts';
import {
  IMPORTED_PAGE_PROPS,
  writeComposingPage,
  writeDeclaredPage,
} from './generated-page-root-cases.ts';

const { createApp, cleanup } = createBuildFixture('oe-page-root-proof');
afterAll(cleanup, 30_000);

test('a light-root composing page root fails closed with the coded light-root refusal', async () => {
  const app = await createApp('oe-page-root-light-');
  await writeComposingPage(app, 'light');
  const { code, output } = await runBuild(app);
  expect(code).not.toBe(0);
  expect(output).toContain('[ROUTE_SCAN_ERROR] Route scan failed:');
  expect(output).toMatch(
    /page route \/ \(index\.tsx\) resolves its page component to generated element <page-probe>/,
  );
  expect(output).toContain('the component root is light');
  // No uncoded crash, no runtime PROGRAM_MISSING fallback.
  expect(output).not.toContain('PROGRAM_MISSING');
});

test('a conditional page-root composition fails closed with the coded no-producer refusal', async () => {
  const app = await createApp('oe-page-root-unsupported-');
  await writeComposingPage(app, 'conditional');
  const { code, output } = await runBuild(app);
  expect(code).not.toBe(0);
  // A component reference inside a condition is mount-only, so the shadow leaf
  // emits no `<Name>__ssr` host producer: the page root keeps the coded
  // generated-page refusal (never an uncoded crash or an empty host).
  expect(output).toContain('[ROUTE_SCAN_ERROR] Route scan failed:');
  expect(output).toContain('the shadow leaf emitted no compiler-owned host producer');
  expect(output).not.toContain('PROGRAM_MISSING');
});

test.each([
  {
    label: 'bare CustomEvent',
    firstLine: '',
    component:
      'export default function Page() { return <button onClick={() => { globalThis.dispatchEvent(new CustomEvent("ready")); }}>ready</button>; }',
    diagnostics: [{ code: 'OEC9043', line: 3, column: 95, message: 'unresolved identifier' }],
  },
  {
    label: 'await in an async function also called during setup',
    firstLine: '',
    component:
      'export default function Page() { const handle = async () => { await Promise.resolve(); }; handle(); return <button onClick={handle}>ready</button>; }',
    diagnostics: [
      {
        code: 'OEC9043',
        line: 3,
        column: 63,
        message: 'OEIR_AWAIT_OUTSIDE_ASYNC',
      },
      {
        code: 'OEC9041',
        line: 3,
        column: 91,
        message: 'ExpressionStatement',
      },
    ],
  },
  {
    label: 'a missing imported props declaration',
    ...IMPORTED_PAGE_PROPS,
    diagnostics: [
      {
        code: 'OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED',
        line: 4,
        column: 37,
        message: 'Input',
      },
    ],
  },
])('a declared shadow page reports the first compiler refusal for $label', async (scenario) => {
  const { diagnostics } = scenario;
  const app = await createApp('oe-page-root-diagnostic-');
  await writeDeclaredPage(app, scenario);
  const result = await runBuild(app, '--diagnostics=json');
  const reportLine = result.output.split('\n').find((line) => line.startsWith('{"format":'));
  expect(result.code, result.output).toBe(1);
  expect(reportLine, result.output).toBeDefined();
  expect(JSON.parse(reportLine!).diagnostics).toEqual([
    expect.objectContaining({ code: 'ROUTE_SCAN_ERROR' }),
    expect.objectContaining({ code: 'OE_COMPILER_DIAGNOSTICS' }),
    ...diagnostics.map(({ message, ...location }) =>
      expect.objectContaining({
        file: 'app/components/page.tsx',
        ...location,
        message: expect.stringContaining(message),
      }),
    ),
  ]);
  for (const { line, column } of diagnostics) {
    expect(result.output).toContain(`app/components/page.tsx:${line}:${column}`);
  }
  expect(result.output).not.toMatch(
    /light-no-producer|OE_ROUTE_SCAN_GENERATED_ELEMENT_PAGE_UNSUPPORTED/,
  );
});
