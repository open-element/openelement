/**
 * route-scanner: missing-tagName note suppression for direct pages.
 *
 * Direct pages default-export a function; they never require a `tagName`
 * export. Plain page routes without tagName must not trigger the advisory
 * note, regardless of how the routes directory is spelled.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { expect, onTestFinished, test } from 'vitest';
import { join, relative } from 'node:path';
import { scanRoutes, takeRouteScanDiagnostics } from '../src/vite/internal/ssg/index.ts';

async function writeRoute(file: string, source: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'oe-scan-tagname-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const routesDir = join(dir, 'routes');
  await mkdir(routesDir);
  await writeFile(join(routesDir, file), source);
  return routesDir;
}

function missingTagNotes() {
  return takeRouteScanDiagnostics().filter(
    (diagnostic) => diagnostic.code === 'OE_SCAN_ROUTE_TAG_NAME_MISSING',
  );
}

test('direct page functions do not require a tagName across path spellings', async () => {
  const routesDir = await writeRoute(
    'plain.tsx',
    `export default function Plain() {
  return <main>plain</main>;
}
`,
  );

  const relRoutesDir = relative(process.cwd(), routesDir);
  await scanRoutes(routesDir);
  await scanRoutes(relRoutesDir);
  expect(missingTagNotes()).toEqual([]);
});

test('a direct page exporting a used content-element tagName stays clean', async () => {
  const routesDir = await writeRoute(
    'contact.tsx',
    `import { defineElement } from '@openelement/element';
export const tagName = 'contact-card';
defineElement(tagName, { render() { return <main>view</main>; } });
export default function Contact() {
  return <main><contact-card></contact-card></main>;
}
`,
  );

  const entries = await scanRoutes(routesDir);
  expect(entries[0]?.functionPage).toBe('Contact');
  expect(missingTagNotes()).toEqual([]);
});

test('an unused tagName export on a direct page is still scanned intact', async () => {
  const routesDir = await writeRoute(
    'orphan.tsx',
    `export const tagName = 'orphan-page';
export default function Orphan() { return <main>orphan</main>; }
`,
  );

  const entries = await scanRoutes(routesDir);
  expect(entries[0]?.pageDefinition).toBe(true);
  expect(entries[0]?.tagName).toBe('orphan-page');
});
