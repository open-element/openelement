import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createBuildLedger } from '../src/vite/internal/build-ledger.ts';

test('ledger measures initial and deferred module graphs and records unknown resources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-ledger-'));
  try {
    const entry = "import './shared.js'; import('./later.js'); import(name);";
    const shared = 'export const shared = 1;';
    const later = 'export const later = 2;';
    await Promise.all([
      writeFile(join(root, 'entry.js'), entry),
      writeFile(join(root, 'shared.js'), shared),
      writeFile(join(root, 'later.js'), later),
    ]);
    const html =
      '<!doctype html><html><head><script type="application/ld+json">{}</script>' +
      '<script type="module" src="/entry.js"></script></head><body><p>Hello</p></body></html>';
    const ledger = await createBuildLedger([{ path: '/', html }], [], root);
    const page = ledger.pages[0]!;
    expect(page.htmlBytes).toBe(Buffer.byteLength(html));
    expect(page.htmlGzipBytes).toBeGreaterThan(0);
    expect(page.domNodes).toBeGreaterThan(5);
    expect(page.javascriptBytes).toBe(Buffer.byteLength(entry + shared));
    expect(page.reachableJavascriptBytes).toBe(Buffer.byteLength(entry + shared + later));
    expect(page.unresolvedScripts).toContain('/entry.js (dynamic import)');
    expect(Object.isFrozen(page)).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
