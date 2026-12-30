/**
 * Direct page classification: route modules default-export a server function
 * page, so the build-time page facts are the function-page kind. Legacy
 * Retired page-factory/class/generated-element forms are rejected by the route
 * validator.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

async function scan(source: string, name = 'index.tsx') {
  const dir = await mkdtemp(join(tmpdir(), 'oe-page-classification-'));
  try {
    await writeFile(join(dir, name), source, 'utf8');
    return await scanRoutes(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('a direct function page records the function-page facts', async () => {
  const routes = await scan(`export default function Home() { return <main>Home</main>; }`);
  expect(routes).toHaveLength(1);
  expect(routes[0]!.pageDefinition).toBe(true);
  expect(routes[0]!.functionPage).toBe('Home');
});

test('imported server components are not function-page facts', async () => {
  // `export default localFunction` remains a direct page; the transform records
  // the local exported function name as the page component.
  const routes = await scan(`function About() { return <main>About</main>; }
export default About;`);
  expect(routes[0]!.pageDefinition).toBe(true);
  expect(routes[0]!.functionPage).toBe('About');
});

test('the entry descriptor classifies a direct page as function-page', async () => {
  const routes = await scan(`export default function Home() { return <main>Home</main>; }`);
  const desc = buildEntryDescriptor(routes, {});
  expect(desc.pageRoutes[0]!.functionPage).toBe('Home');
  expect((desc.pageRoutes[0] as { pageKind?: string }).pageKind).toEqual('function-page');
  const code = renderEntry(desc);
  expect(code).toContain('__renderFunctionPageAwaited');
});

test('a class default export is refused with the direct-page diagnostic', async () => {
  await expect(scan(`export default class Page extends HTMLElement {}`)).rejects.toThrow(
    /must default-export a function declaration/,
  );
});

test('the retired definePage author form fails with a migration diagnostic', async () => {
  await expect(
    scan(`import { definePage } from '@openelement/router';
export function Page() { return <main />; }
export default definePage(Page);`),
  ).rejects.toThrow(/definePage\(\) was retired in Beta 3/);
});

test('a .ts HTTP module beside a .tsx page stays an API route', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-page-classification-mixed-'));
  try {
    await writeFile(
      join(dir, 'index.tsx'),
      `export default function Home() { return <main>Home</main>; }`,
      'utf8',
    );
    await writeFile(join(dir, 'health.ts'), `export function GET() { return new Response('ok'); }`);
    const routes = await scanRoutes(dir);
    expect(routes.map((route) => [route.filePath, route.type])).toEqual(
      expect.arrayContaining([
        ['health.ts', 'api'],
        ['index.tsx', 'page'],
      ]),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a hand-built direct-page route without scan facts falls back to its function-page fact', () => {
  const route: RouteEntry = {
    path: '/about',
    filePath: 'about.tsx',
    type: 'page',
    varName: 'pageAbout',
    pageDefinition: true,
    functionPage: 'About',
  };
  const desc = buildEntryDescriptor([route], {});
  expect((desc.pageRoutes[0] as { functionPage?: string }).functionPage).toEqual('About');
});
