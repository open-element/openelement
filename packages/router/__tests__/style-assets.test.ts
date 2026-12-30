/**
 * @openelement/router — the style-edge intercept (the ADR-0164 protocol after
 * the #1558 file-based authoring retirement).
 *
 * Unit coverage of the router-side seam: the fail-closed intercept of a
 * compiled module's authored `.css` edges, the client build's `.css` emission
 * (content-hashed file name, verbatim file bytes, emission records), the
 * sheet adapter forms (fetch today — synchronous sheet, asynchronous readiness
 * recorded under the protocol key; the native form behind the recorded
 * capability verdict), the SSR half reading the same authored file, and the
 * dev inline adapter. The real-build consumer form — island JS without
 * component CSS text, the emitted asset, the manifest styles field,
 * multi-island reuse — is pinned by style-asset-build.test.ts.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { beforeEach, afterEach, describe, expect, test } from 'vitest';
import {
  clearStyleRequests,
  registerStyleEdges,
  registerStyleRequest,
  styleRequestFile,
  styleRequestModuleId,
} from '../src/vite/internal/style-requests.ts';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import { STYLE_SHEET_READY } from '@openelement/protocol/style-sheet';
import { ClientBuildErrorCode } from '../src/internal/error-codes.ts';
import {
  type StyleAssetRecord,
  fetchSheetAdapterModule,
  styleAssetFileName,
  styleAssetGraphId,
  styleAssetHash,
  styleAssetRegistryKey,
} from '../src/vite/internal/style-assets-identity.ts';
import { clientStyleAssetPlugin } from '../src/vite/internal/style-assets-edge.ts';
import { devStyleAssetPlugin } from '../src/vite/internal/style-assets-dev.ts';
import { serverStyleAssetPlugin } from '../src/vite/internal/style-assets-server-build.ts';

const styleContext = {};

const SPECIFIER = './open-layout.css';
const SHEET = ':host { display: block; }\n.open-layout { color: red; }\n';

let sheetDir: string;
let importer: string;
let sheetFile: string;
let registryKey: string;

beforeEach(async () => {
  clearStyleRequests(styleContext);
  sheetDir = await mkdtemp(join(tmpdir(), 'oe-style-assets-'));
  // A tracked importing module and its authored sheet file: the protocol's
  // one byte source.
  importer = join(sheetDir, 'app', 'components', 'open-layout.tsx');
  sheetFile = styleRequestFile(importer, SPECIFIER);
  registryKey = styleRequestModuleId(importer, SPECIFIER);
  await mkdir(join(sheetDir, 'app', 'components'), { recursive: true });
  await writeFile(sheetFile, SHEET, 'utf8');
  registerStyleRequest(styleContext, {
    moduleId: registryKey,
    importer,
    specifier: SPECIFIER,
    file: sheetFile,
  });
});

afterEach(async () => {
  clearStyleRequests(styleContext);
  await rm(sheetDir, { recursive: true, force: true });
});

test('graph ids round-trip the registry key behind a JS-typed virtual id', () => {
  const graphId = styleAssetGraphId(registryKey);
  // The id must not end with a css suffix: the toolchain infers the module
  // type from the extension, and a .css-suffixed id is processed as a CSS
  // module — the load result is ignored (reproduced MISSING_EXPORT).
  expect(graphId.endsWith('.css')).toBe(false);
  expect(graphId.endsWith('.js')).toBe(true);
  expect(styleAssetRegistryKey(graphId)).toEqual(registryKey);
  expect(styleAssetRegistryKey('./open-layout.css')).toBeUndefined();
});

test('the client plugin intercepts edges from tracked importers only', () => {
  const plugin = clientStyleAssetPlugin(styleContext, new Map<string, StyleAssetRecord>());
  const resolveId = plugin.resolveId as (
    this: unknown,
    source: string,
    importer?: string,
  ) => string | null;
  expect(resolveId.call({}, SPECIFIER, importer)).toEqual(styleAssetGraphId(registryKey));
  // A plain app stylesheet (importer with no registered edges) passes
  // through to vite's own CSS channel untouched.
  expect(resolveId.call({}, './global.css', '/proj/app/other.ts')).toEqual(null);
  // An importer-less .css source is never an authored module edge.
  expect(resolveId.call({}, SPECIFIER)).toEqual(null);
  // Query-suffixed specifiers (string channels) are not sheet edges.
  expect(resolveId.call({}, './open-layout.css?raw', importer)).toEqual(null);
});

test('the client plugin fails closed on a tracked edge with no registry entry', () => {
  const plugin = clientStyleAssetPlugin(styleContext, new Map<string, StyleAssetRecord>());
  const resolveId = plugin.resolveId as (
    this: unknown,
    source: string,
    importer?: string,
  ) => string | null;
  // A tracked importer whose .css edge carries no entry: a defect (the
  // compiled-element transform registers every edge it admits).
  registerStyleRequest(styleContext, {
    moduleId: styleRequestModuleId(importer, './tracked.css'),
    importer,
    specifier: './tracked.css',
    file: styleRequestFile(importer, './tracked.css'),
  });
  const error = assertThrowsIncludes(
    () => resolveId.call({}, './rogue.css', importer),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED);
});

test('identical sheets share one asset named after the final CSS bytes', async () => {
  const root = await realpath(join(sheetDir, 'app', 'components'));
  const entry = join(root, 'entry.js');
  await writeFile(
    entry,
    `import a from '${SPECIFIER}'; import b from './copy.css'; console.log(a,b);`,
  );
  await writeFile(join(root, 'copy.css'), SHEET);
  registerStyleEdges(styleContext, entry, [SPECIFIER, './copy.css']);
  const records = new Map<string, StyleAssetRecord>();
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [clientStyleAssetPlugin(styleContext, records)],
    build: { write: false, rolldownOptions: { input: entry } },
  });
  if (!('output' in result)) throw new Error('Expected a single build output');
  const assets = result.output.filter((item) => item.type === 'asset');
  expect(assets).toHaveLength(1);
  const css = String(assets[0]!.source);
  expect(css).toContain('.open-layout');
  expect(assets[0]!.fileName).toEqual(styleAssetFileName(css));
  expect(records.size).toBe(2);
  for (const record of records.values())
    expect(record).toEqual({ fileName: assets[0]!.fileName, hash: styleAssetHash(css) });
});

test.each(['/client/', './'])(
  'authored sheets preserve emitted asset URLs under %s',
  async (base) => {
    const root = await realpath(join(sheetDir, 'app', 'components'));
    const entry = join(root, 'entry.js');
    await writeFile(entry, `import sheet from '${SPECIFIER}'; console.log(sheet);`);
    await writeFile(
      sheetFile,
      '@import "@theme/colors.css";@font-face{src:url(./proof.woff2?v=2)}a{background:url(./card.png)}',
    );
    await writeFile(join(root, 'proof.woff2'), 'font bytes');
    await writeFile(join(root, 'colors.css'), '.theme{color:red}');
    const [request] = registerStyleEdges(styleContext, entry, [SPECIFIER], 'oe-card');
    async function render(image: string) {
      await writeFile(join(root, 'card.png'), image);
      const records = new Map<string, StyleAssetRecord>();
      const result = await build({
        root,
        base,
        resolve: { alias: { '@theme': root } },
        configFile: false,
        logLevel: 'silent',
        plugins: [clientStyleAssetPlugin(styleContext, records)],
        build: { write: false, rolldownOptions: { input: entry } },
      });
      if (!('output' in result)) throw new Error('Expected a single build output');
      const fileName = records.get(request!.moduleId)?.fileName;
      const sheet = result.output.find((item) => item.fileName === fileName);
      if (sheet?.type !== 'asset') throw new Error('Missing registered stylesheet');
      const css = String(sheet.source);
      expect(css).toContain('@scope (oe-card)');
      expect(css).toContain('.theme');
      expect(fileName).toEqual(styleAssetFileName(css));
      for (const [extension, suffix] of [
        ['.woff2', '?v=2'],
        ['.png', ''],
      ] as const) {
        const asset = result.output.find((item) => item.fileName.endsWith(extension));
        if (!asset) throw new Error(`Missing emitted ${extension} asset`);
        const target = base === './' ? asset.fileName.slice('assets/'.length) : asset.fileName;
        expect(css).toContain(`url(${base}${target}${suffix})`);
      }
      return fileName;
    }
    const first = await render('image bytes');
    expect(await render('changed bytes')).not.toBe(first);
  },
);

test('the fetch adapter exports the sheet synchronously and records readiness', () => {
  const adapter = fetchSheetAdapterModule('ref-1');
  expect(adapter).toContain('import.meta.ROLLUP_FILE_URL_ref-1');
  // The sheet exists synchronously: the compiled class binds it in `static
  // styles`, so the class export must not sit behind the asset's evaluation
  // (the WebKit overlapping-evaluation race, KR-2).
  expect(adapter).not.toContain('await fetch(sheetUrl)');
  expect(adapter).not.toContain('await sheet.replace(');
  expect(adapter.indexOf('const sheet = new CSSStyleSheet();')).toBeLessThan(
    adapter.indexOf('const ready = fetch(sheetUrl)'),
  );
  expect(adapter).toContain('.then((css) => sheet.replace(css));');
  expect(adapter).toContain('export default sheet;');
  // Readiness rides the protocol's one canonical key, and the stored promise
  // keeps its rejected state: the catch only prevents an unhandled rejection
  // before a root consumes it.
  expect(adapter).toContain(`sheet['${STYLE_SHEET_READY}'] = ready;`);
  expect(adapter).toContain('void ready.catch(() => {});');
  // No document-head sink of any kind: the adapter's only CSS channel is the
  // constructable sheet it exports.
  expect(adapter).not.toContain('appendChild');
  expect(adapter).not.toContain("createElement('style')");
  expect(adapter).not.toContain('createElement("style")');
  // Fail-closed failure mode: a non-ok response and a failed replace both reject
  // the readiness promise the runtime gates on (ADR-0164 App. D).
  expect(adapter).toContain('if (!response.ok)');
  expect(adapter).toContain('throw new Error');
});

test('the only emitted adapter never carries a native CSS module script import', () => {
  expect(fetchSheetAdapterModule('ref-1')).not.toContain("with { type: 'css' }");
});

test("the SSR half declares the client build's emitted asset, never its text", () => {
  const plugin = serverStyleAssetPlugin(styleContext, {
    files: new Map([[registryKey, 'assets/0123456789ab.css']]),
    base: '/sub/',
  });
  const load = plugin.load as (this: unknown, id: string) => string | null;
  const adapter = load.call({}, styleAssetGraphId(registryKey));
  // One resource, one delivery: the server half names the emitted asset under
  // the configured base and carries NO sheet text — the DSD template then
  // declares a parser-visible link instead of an inline stylesheet.
  expect(adapter).toContain('/sub/client/assets/0123456789ab.css');
  expect(adapter).not.toContain('replaceSync');
  expect(adapter).not.toContain(SHEET.trim());
  expect(adapter).not.toContain('document.head');
});

test.each(['project', 'package'])('a missing %s sheet fails SSR without embedding CSS', (owner) => {
  const plugin = serverStyleAssetPlugin(styleContext);
  const load = plugin.load as (this: unknown, id: string) => string | null;
  const root = owner === 'project' ? sheetDir : join(sheetDir, 'elsewhere');
  const error = assertThrowsIncludes(
    () => load.call({ environment: { config: { root } } }, styleAssetGraphId(registryKey)),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED);
  expect(error.message).toContain(sheetFile);
  expect(error.message).toContain('has no emitted asset');
});

test('the dev plugin serves the resource-URL adapter, fail-closed', async () => {
  const plugin = devStyleAssetPlugin(styleContext);
  const resolveId = plugin.resolveId as (
    this: unknown,
    source: string,
    importer?: string,
  ) => string | null;
  expect(resolveId.call({}, SPECIFIER, importer)).toEqual(styleAssetGraphId(registryKey));
  // Same fail-closed posture as the builds: a tracked edge without a
  // registry entry fails the resolve.
  registerStyleRequest(styleContext, {
    moduleId: styleRequestModuleId(importer, './tracked.css'),
    importer,
    specifier: './tracked.css',
    file: styleRequestFile(importer, './tracked.css'),
  });
  const error = assertThrowsIncludes(
    () => resolveId.call({}, './rogue.css', importer),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED);

  // The client half carries the dev resource URL and the live-sheet holder —
  // never the authored bytes, never a `replaceSync` of text, never a node.
  const load = plugin.load as (this: unknown, id: string) => Promise<string | null>;
  const clientAdapter = (await load.call(
    { environment: { name: 'client' } },
    styleAssetGraphId(registryKey),
  )) as string;
  expect(clientAdapter).toContain('fetch(');
  expect(clientAdapter).toMatch(/\/\.openElement\/authored-css\.[0-9a-f]{16}\.css/);
  expect(clientAdapter).toContain('__openElementDevStyleSheets');
  expect(clientAdapter, 'the live flag makes an edit reach connected roots').toContain(
    '__openElementStyleSheetLive',
  );
  expect(clientAdapter, 'no authored CSS text rides the module').not.toContain(SHEET);
  expect(clientAdapter).not.toContain('replaceSync');
  expect(clientAdapter).not.toContain('appendChild');
  expect(clientAdapter).toContain('export default sheet;');

  // The server half declares the same resource and never fetches it: its
  // delivery is the parser-visible link the DSD template / head carries.
  const serverAdapter = (await load.call({}, styleAssetGraphId(registryKey))) as string;
  expect(serverAdapter).toContain(
    "import { StyleSheet } from '@openelement/element/internal/style-sheet';",
  );
  expect(serverAdapter).toMatch(
    /sheet\['__openElementStyleSheetUrl'\] = "\/\.openElement\/authored-css\.[0-9a-f]{16}\.css";/,
  );
  expect(serverAdapter, 'no authored CSS text rides the shim').not.toContain(SHEET);
  expect(serverAdapter).not.toContain('fetch(');
});

test('the SSR half registers the island style DECLARATIONS, not only the client', () => {
  // Found by porting a styled `ssr: false` shadow island onto the generated
  // lane: the island's own `import sheet from './x.css'` resolved in the CLIENT
  // build (whose discovery pass registers the declarations) but fell through to
  // Vite's CSS plugin in the SSG build, which has no default export — the whole
  // build failed with MISSING_EXPORT.
  //
  // The registry is process-wide, and the client build ran first in the same
  // process, so the failure was not a missing registration per se but a missing
  // BUILD-START: this plugin never gave itself a chance to see the declarations
  // its own `load` depends on. Registering in `buildStart` makes the SSR half
  // read the SAME registry the client half wrote.
  const plugin = serverStyleAssetPlugin(styleContext);
  expect(typeof plugin.buildStart, 'the SSR style half must run a buildStart').toBe('function');
});

describe('CL-8: parent-relative sheet specifiers resolve, never ride verbatim', () => {
  test('../theme.css lands on the parent directory with no .. residue', () => {
    expect(styleRequestFile('/proj/src/nested/card.ts', '../theme.css')).toEqual(
      '/proj/src/theme.css',
    );
  });

  test('./ and bare forms are byte-identical to before', () => {
    expect(styleRequestFile('/proj/src/card.ts', './theme.css')).toEqual('/proj/src/theme.css');
    expect(styleRequestFile('/proj/src/card.ts', 'theme.css')).toEqual('/proj/src/theme.css');
  });
});

test('the nested authored-sheet compile runs the style engine plugins supplied by the build', async () => {
  const root = await realpath(join(sheetDir, 'app', 'components'));
  const entry = join(root, 'entry.js');
  await writeFile(entry, `import sheet from '${SPECIFIER}'; console.log(sheet);`);
  await writeFile(sheetFile, ':host { color: PENDING; }\n');
  registerStyleEdges(styleContext, entry, [SPECIFIER]);
  const records = new Map<string, StyleAssetRecord>();
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [
      clientStyleAssetPlugin(styleContext, records, () => [
        {
          name: 'proof-css-transform',
          enforce: 'pre' as const,
          transform(code: string, id: string) {
            if (!id.endsWith('.css')) return null;
            return { code: code.replace('PENDING', 'RESOLVED'), map: null };
          },
        },
      ]),
    ],
    build: { write: false, rolldownOptions: { input: entry } },
  });
  if (!('output' in result)) throw new Error('Expected a single build output');
  const sheet = result.output.find(
    (item): item is Extract<(typeof result.output)[number], { type: 'asset' }> =>
      item.type === 'asset' && item.fileName.endsWith('.css'),
  );
  expect(sheet, 'authored sheet asset emitted').toBeDefined();
  expect(String(sheet!.source)).toContain('RESOLVED');
  expect(String(sheet!.source)).not.toContain('PENDING');
});
