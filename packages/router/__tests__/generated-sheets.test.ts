/**
 * @openelement/router — the generated-sheet emitter, driven directly.
 *
 * Drives `generatedSheetsPlugin` through its hooks with a stub plugin context:
 * content-addressed `.css` assets, adapter module carrying the sheet protocol
 * (never a DOM write), empty compile producing no asset while staying
 * resolvable, foreign ids ignored, `url()` targets emitted beside the sheet
 * and rebased in `generateBundle`, and byte-backed assets handled.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { afterAll, expect, test } from 'vitest';
import {
  generatedSheetBase,
  generatedSheetGraphId,
  generatedSheetsPlugin,
  type SheetFileNameRecord,
} from '../src/vite/internal/generated-sheets.ts';

const ROOT = await mkdtemp(join(tmpdir(), 'oe-generated-sheets-'));
afterAll(() => rm(ROOT, { recursive: true, force: true }));

interface EmittedAsset {
  readonly referenceId: string;
  readonly fileName: string;
  readonly source: string | Uint8Array;
  readonly named: boolean;
}

function stubContext(assets: EmittedAsset[]) {
  let counter = 0;
  return {
    environment: { config: { base: '/' } },
    emitFile(file: {
      type: 'asset';
      fileName?: string;
      name?: string;
      source: string | Uint8Array;
    }): string {
      counter += 1;
      const referenceId = `ref-${counter}`;
      assets.push({
        referenceId,
        fileName: file.fileName ?? `assets/${file.name ?? 'unnamed'}`,
        source: file.source,
        named: file.fileName === undefined,
      });
      return referenceId;
    },
    getFileName(): string {
      return 'assets/referenced-hash.png';
    },
  };
}

function makeSheetPlugin(cssText: string): {
  plugin: Plugin;
  record: SheetFileNameRecord;
  specifier: string;
} {
  const specifier = 'virtual:oe-test-components';
  const record: SheetFileNameRecord = { fileName: undefined };
  const plugin = generatedSheetsPlugin([
    {
      specifier,
      graphId: generatedSheetGraphId('test-components'),
      urlBase: generatedSheetBase(ROOT),
      record,
      compile: () => Promise.resolve(cssText),
    },
  ]);
  return { plugin, record, specifier };
}

test('the emitter emits a sheet under its own content address and hands back an adapter', async () => {
  const { plugin, record, specifier } = makeSheetPlugin('.gap-2 { gap: 0.5rem; }\n');
  const assets: EmittedAsset[] = [];
  const context = stubContext(assets);
  await (plugin.buildStart as () => Promise<void>).call(context);

  const sheets = assets.filter((asset) => !asset.named);
  expect(sheets.length, 'one sheet emitted').toBe(1);
  expect(sheets[0]!.fileName, 'content address').toMatch(/^assets\/[0-9a-f]{12}\.css$/);
  expect(record.fileName).toBe(sheets[0]!.fileName);

  const loaded = await (plugin.load as (id: string) => Promise<string | undefined>).call(
    context,
    (plugin.resolveId as (id: string) => string | null).call(context, specifier)!,
  );
  expect(loaded, 'the specifier answers a module').toContain('__openElementStyleReady');
  expect(loaded, 'the sheet is created synchronously').toContain('new CSSStyleSheet()');
  expect(loaded, 'filled by replace()').toContain('sheet.replace(');
  expect(loaded, 'never a DOM node').not.toContain('createElement');
  expect(loaded, 'the adapter points at this build’s emitted file').toContain(
    `import.meta.ROLLUP_FILE_URL_${sheets[0]!.referenceId}`,
  );
});

test('an empty compile emits nothing and still answers a resolvable module', async () => {
  const { plugin, record, specifier } = makeSheetPlugin('   ');
  const assets: EmittedAsset[] = [];
  const context = stubContext(assets);
  await (plugin.buildStart as () => Promise<void>).call(context);

  expect(assets.filter((asset) => !asset.named).length).toBe(0);
  expect(record.fileName).toBeUndefined();

  const graphId = (plugin.resolveId as (id: string) => string | null).call(context, specifier)!;
  expect(graphId).not.toBeNull();
  const loaded = await (plugin.load as (id: string) => Promise<string | undefined>).call(
    context,
    graphId,
  );
  expect(loaded).toBe('export default undefined;\n');
});

test('foreign ids are not this emitter’s, in either direction', async () => {
  const { plugin } = makeSheetPlugin('.a { color: red; }');
  const context = stubContext([]);
  expect((plugin.resolveId as (id: string) => string | null).call(context, 'other.ts')).toBeNull();
  expect(
    await (plugin.load as (id: string) => Promise<string | null>).call(context, 'other.ts'),
  ).toBeNull();
});

test('url() targets the sheet references are emitted beside it and resolved to their own URL', async () => {
  const entryBase = generatedSheetBase(ROOT);
  const referenced = join(entryBase, 'probe-texture.png');
  await mkdir(entryBase, { recursive: true });
  await writeFile(referenced, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const css = [
    ".probe-texture { background: url('./probe-texture.png'); }",
    ".probe-inline { background: url('data:image/gif;base64,R0lGOD'); }",
    '.probe-frag { background: url(#probe-paint); }',
    ".probe-absolute { background: url('/probe-public.png'); }",
    ".probe-remote { background: url('https://example.invalid/a.png'); }",
  ].join('\n');
  const { plugin, record } = makeSheetPlugin(css);
  const assets: EmittedAsset[] = [];
  const context = stubContext(assets);
  await (plugin.buildStart as () => Promise<void>).call(context);

  const sheet = assets.find((asset) => asset.fileName === record.fileName)!;
  const beforeResolve = String(sheet.source);
  expect(
    assets.some((asset) => asset.named && asset.fileName.endsWith('probe-texture.png')),
    'the referenced file is emitted beside the sheet',
  ).toBe(true);
  expect(beforeResolve).toContain('__OE_COMPONENT_URL__');
  expect(beforeResolve).toContain('data:image/gif;base64');
  expect(beforeResolve).toContain('url(#probe-paint)');
  expect(beforeResolve).toContain('/probe-public.png');
  expect(beforeResolve).toContain('https://example.invalid/a.png');

  const bundle: Record<string, { type: 'asset'; source: string | Uint8Array }> = {
    [sheet.fileName]: { type: 'asset', source: sheet.source },
  };
  const generateContext = {
    environment: { config: { base: '/' } },
    getFileName: () => 'assets/probe-texture-ABC123.png',
  };
  const runGenerate = (target: unknown): void => {
    (plugin.generateBundle as unknown as (options: unknown, bundle: unknown) => void).call(
      generateContext,
      {},
      target,
    );
  };
  runGenerate(bundle);

  const resolved = bundle[sheet.fileName]!.source;
  const afterResolve =
    typeof resolved === 'string' ? resolved : Buffer.from(resolved).toString('utf8');
  expect(afterResolve).not.toContain('__OE_COMPONENT_URL__');
  expect(afterResolve).toContain("url('/assets/probe-texture-ABC123.png')");
  expect(afterResolve).toContain('url(#probe-paint)');
  runGenerate({});
});

test('a build with no emission yet, and a bundle holding bytes, are both handled', async () => {
  const { plugin, record } = makeSheetPlugin('.gap-2 { gap: 0.5rem; }');
  const assets: EmittedAsset[] = [];
  const context = stubContext(assets);
  const runGenerate = (target: unknown, self: unknown): void => {
    (plugin.generateBundle as unknown as (options: unknown, bundle: unknown) => void).call(
      self,
      {},
      target,
    );
  };
  const self = {
    environment: { config: { base: '' } },
    getFileName: () => 'assets/bytes-target.png',
  };

  runGenerate({}, self);

  await (plugin.buildStart as () => Promise<void>).call(context);
  const sheet = assets.find((asset) => asset.fileName === record.fileName)!;
  const bundle: Record<string, { type: 'asset'; source: string | Uint8Array }> = {
    [sheet.fileName]: { type: 'asset', source: Buffer.from('body{color:red}') },
  };
  runGenerate(bundle, self);
  const resolved = bundle[sheet.fileName]!.source;
  const text = typeof resolved === 'string' ? resolved : Buffer.from(resolved).toString('utf8');
  expect(text).toBe('body{color:red}');
});
