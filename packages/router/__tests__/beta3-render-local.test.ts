/**
 * F-2: `render` is a build-time page control export and must be declared in
 * the route module itself. Named re-exports (including aliases) fail with
 * OE-ROUTE-010 before the static middleware/staticPaths diagnostics, while
 * local `export { render }`, re-exported `head` and `export *` helpers keep
 * their existing behavior.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { normalizePageSource, validateDirectPage } from '../src/vite/internal/page-source.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';

const page = 'export default function Page() { return <main />; }';

test('OE-ROUTE-010 rejects render re-export forms with a file location', () => {
  const cases: Array<[string, number, number]> = [
    [`export { render } from './_mode';\n${page}`, 1, 10],
    [`export { render as render } from './_mode';\n${page}`, 1, 20],
    [`export { mode as render } from './_mode';\n${page}`, 1, 18],
    [`\n\nexport { render } from './_mode';\n${page}`, 3, 10],
    [`export * as render from './_mode';\n${page}`, 1, 13],
    [`import { render } from './_mode';\nexport { render };\n${page}`, 2, 10],
    [`import { render } from './_mode';\nexport { render as render };\n${page}`, 2, 20],
    [`import { mode as render } from './_mode';\nexport { render };\n${page}`, 2, 10],
    [`import * as mode from './_mode';\nexport { mode as render };\n${page}`, 2, 18],
    [`import render from './_mode';\nexport { render };\n${page}`, 2, 10],
    [
      `import { render } from './_mode';\nexport { render };\nexport const other = 1;\n${page}`,
      2,
      10,
    ],
  ];
  for (const [source, line, column] of cases) {
    let caught: unknown;
    try {
      validateDirectPage(source, 'app/routes/render.tsx', false);
    } catch (error) {
      caught = error;
    }
    expect(caught, source).toBeDefined();
    const error = caught as { code?: string; message?: string };
    expect(error.code, source).toBe('OE-ROUTE-010');
    expect(error.message, source).toContain('OE-ROUTE-010');
    expect(error.message, source).toContain(`app/routes/render.tsx:${line}:${column}`);
    expect(error.message, source).toContain('render must be declared locally');
    expect(error.message, source).toContain("export const render = 'dynamic'");
  }
});

test('OE-ROUTE-010 wins over the middleware and staticPaths diagnostics on re-exported render', () => {
  const middleware =
    "export const middleware = [() => new Response('blocked', { status: 403 })];\n";
  expect(() =>
    validateDirectPage(
      `${middleware}export { render } from './_mode';\n${page}`,
      'page.tsx',
      false,
    ),
  ).toThrow(/OE-ROUTE-010/);
  expect(() =>
    validateDirectPage("export { render } from './_mode';\n" + page, 'posts/[id].tsx', true),
  ).toThrow(/OE-ROUTE-010/);
});

test('local render, re-exported head and export * helpers stay valid', () => {
  for (const source of [
    `const render = 'dynamic';\nexport { render };\n${page}`,
    `const mode = 'dynamic';\nexport { mode as render };\n${page}`,
    `export const render = 'static';\n${page}`,
    `export { head } from './_head';\nexport const render = 'dynamic';\n${page}`,
    `export { head } from './_head';\n${page}`,
    `export * from './_helpers';\n${page}`,
    `export * from './_helpers';\nexport const render = 'static';\n${page}`,
    `export * as helpers from './_helpers';\n${page}`,
  ]) {
    expect(() => validateDirectPage(source, 'app/routes/page.tsx', false), source).not.toThrow();
  }
});

test('direct-page lowering keeps local render and re-exported head, and rejects re-exported render', () => {
  const local = normalizePageSource(
    `const render = 'dynamic';\nexport { render };\n${page}`,
    'index.tsx',
  )!;
  expect(local).toContain('renderIntent: { mode: render }');

  const headReexport = normalizePageSource(
    `export { head } from './_head';\nexport const render = 'dynamic';\n${page}`,
    'index.tsx',
  )!;
  expect(headReexport).toContain('import { head as __oe_direct_reexport_head } from "./_head"');
  expect(headReexport).toContain('head: __oe_direct_reexport_head');
  expect(headReexport).toContain('renderIntent: { mode: render }');

  expect(() =>
    normalizePageSource(`export { render } from './_mode';\n${page}`, 'index.tsx'),
  ).toThrow(/OE-ROUTE-010/);
});

test('route scanning fails with OE-ROUTE-010 for a re-exported render', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-local-'));
  try {
    await mkdir(join(root, 'app/routes'), { recursive: true });
    await writeFile(join(root, 'app/routes/_mode.ts'), "export const render = 'dynamic';\n");
    await writeFile(
      join(root, 'app/routes/render.tsx'),
      `export { render } from './_mode';\n${page}`,
    );
    let caught: unknown;
    try {
      await scanRoutes('app/routes', '', { root });
    } catch (error) {
      caught = error;
    }
    const error = caught as { code?: string; message?: string } | undefined;
    expect(error?.code).toBe('OE-ROUTE-010');
    expect(error?.message).toContain('app/routes/render.tsx:1:10');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('route scanning fails with OE-ROUTE-010 for imported and namespace render re-exports', async () => {
  for (const source of [
    `import { render } from './_mode';\nexport { render };\n${page}`,
    `export * as render from './_mode';\n${page}`,
  ]) {
    const root = await mkdtemp(join(tmpdir(), 'oe-render-local-'));
    try {
      await mkdir(join(root, 'app/routes'), { recursive: true });
      await writeFile(join(root, 'app/routes/_mode.ts'), "export const render = 'dynamic';\n");
      await writeFile(join(root, 'app/routes/render.tsx'), source);
      let caught: unknown;
      try {
        await scanRoutes('app/routes', '', { root });
      } catch (error) {
        caught = error;
      }
      const error = caught as { code?: string; message?: string } | undefined;
      expect(error?.code, source).toBe('OE-ROUTE-010');
      expect(error?.message, source).toContain('app/routes/render.tsx:');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});
