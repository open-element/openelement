import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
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

test('ledger counts modulepreload roots and their static imports as initial, deduped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-ledger-preload-'));
  try {
    const entry = "import './shared.js'; import('./later.js');";
    const shared = 'export const shared = 1;';
    const later = 'export const later = 2;';
    const preload = "import './preload-shared.js'; export const preload = 3;";
    const preloadShared = 'export const preloadShared = 4;';
    await Promise.all([
      writeFile(join(root, 'entry.js'), entry),
      writeFile(join(root, 'shared.js'), shared),
      writeFile(join(root, 'later.js'), later),
      writeFile(join(root, 'preload.js'), preload),
      writeFile(join(root, 'preload-shared.js'), preloadShared),
    ]);
    // The same module is named as a script root and as a modulepreload; the
    // preload root is also repeated. Each URL must contribute its bytes once.
    const html =
      '<!doctype html><html><head>' +
      '<link rel="modulepreload" href="/preload.js">' +
      '<link rel="modulepreload" href="/preload.js">' +
      '<link rel="modulepreload" href="/entry.js">' +
      '<script type="module" src="/entry.js"></script>' +
      '</head><body></body></html>';
    const ledger = await createBuildLedger([{ path: '/', html }], [], root);
    const page = ledger.pages[0]!;
    const initialCode = [entry, shared, preload, preloadShared];
    expect(page.javascriptBytes).toBe(
      initialCode.reduce((total, code) => total + Buffer.byteLength(code), 0),
    );
    expect(page.javascriptGzipBytes).toBe(
      initialCode.reduce((total, code) => total + gzipSync(code).length, 0),
    );
    // The dynamic import target is reachable, not initial.
    expect(page.reachableJavascriptBytes).toBe(
      [...initialCode, later].reduce((total, code) => total + Buffer.byteLength(code), 0),
    );
    expect(page.unresolvedScripts).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ledger reports missing and external modulepreloads and ignores non-modulepreload links', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-ledger-preload-miss-'));
  try {
    const good = 'export const good = 1;';
    const second = 'export const second = 2;';
    await Promise.all([
      writeFile(join(root, 'good.js'), good),
      writeFile(join(root, 'second.js'), second),
    ]);
    const html =
      '<!doctype html><html><head>' +
      '<link rel="ModulePreload" href="/good.js">' +
      '<link rel="modulepreload" href="second.js">' +
      '<link rel="modulepreload" href="/missing.js">' +
      '<link rel="modulepreload" href="https://cdn.example.com/x.js">' +
      '<link rel="modulepreload" href="">' +
      '<link rel="preload" as="script" href="/not-a-modulepreload.js">' +
      '<script type="module" src="/good.js"></script>' +
      '</head><body></body></html>';
    const ledger = await createBuildLedger([{ path: '/', html }], [], root);
    const page = ledger.pages[0]!;
    expect(page.javascriptBytes).toBe(Buffer.byteLength(good + second));
    expect(page.reachableJavascriptBytes).toBe(Buffer.byteLength(good + second));
    // Missing same-origin files and external URLs cannot be measured; the
    // ledger records both. A preload link without rel=modulepreload is not
    // part of the module graph, and an empty href is ignored.
    expect(page.unresolvedScripts).toEqual(['/missing.js', 'https://cdn.example.com/x.js']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ledger resolves base-prefixed URLs against the output root (path and absolute base)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-ledger-base-'));
  try {
    const entry = "import './chunk.js';\n";
    const chunk = 'export const chunk = 1;\n';
    await mkdir(join(root, 'client'), { recursive: true });
    await writeFile(join(root, 'client/entry.js'), entry);
    await writeFile(join(root, 'client/chunk.js'), chunk);
    const pathHtml =
      '<!doctype html><html><head>' +
      '<link rel="modulepreload" href="/sub/client/chunk.js">' +
      '<script type="module" src="/sub/client/entry.js"></script>' +
      '</head><body></body></html>';
    const pathLedger = await createBuildLedger([{ path: '/', html: pathHtml }], [], root, '/sub/');
    const pathPage = pathLedger.pages[0]!;
    expect(pathPage.javascriptBytes).toBe(Buffer.byteLength(entry) + Buffer.byteLength(chunk));
    expect(pathPage.unresolvedScripts).toEqual([]);

    // A full-URL base emits absolute asset URLs on that origin; the pathname
    // still maps to the same outDir-relative files.
    const absoluteBase = 'https://cdn.example/sub/';
    const absoluteHtml =
      '<!doctype html><html><head>' +
      '<link rel="modulepreload" href="https://cdn.example/sub/client/chunk.js">' +
      '<script type="module" src="https://cdn.example/sub/client/entry.js"></script>' +
      '</head><body></body></html>';
    const absoluteLedger = await createBuildLedger(
      [{ path: '/', html: absoluteHtml }],
      [],
      root,
      absoluteBase,
    );
    const absolutePage = absoluteLedger.pages[0]!;
    expect(absolutePage.javascriptBytes).toBe(Buffer.byteLength(entry) + Buffer.byteLength(chunk));
    expect(absolutePage.unresolvedScripts).toEqual([]);

    // A foreign origin remains unresolved even with a base configured.
    const foreignLedger = await createBuildLedger(
      [
        {
          path: '/',
          html: '<!doctype html><html><head><script type="module" src="https://other.example/client/entry.js"></script></head></html>',
        },
      ],
      [],
      root,
      absoluteBase,
    );
    expect(foreignLedger.pages[0]!.javascriptBytes).toBe(0);
    expect(foreignLedger.pages[0]!.unresolvedScripts).toEqual([
      'https://other.example/client/entry.js',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
