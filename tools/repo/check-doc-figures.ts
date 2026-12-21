import process from 'node:process';
import { SITE_ORIGIN } from '../../www/app/site-ui/site-url.ts';
import { HOME_COUNTER_FIGURE, DOC_FIGURE_GZIP_ARGS } from '../../www/app/data/home-measurements.ts';
import { clientImportGraph, payloadClosure } from '../lib/payload-closure.ts';
import { attributeValue, findTags } from '../lib/built-html.ts';
import { routeFromRelativePath } from '../../packages/router/src/vite/internal/ssg/island-manifest.ts';
import {
  BROWSER_ENTRY_GRAPH_ARTIFACT_FILE,
  type BrowserEntryGraphArtifact,
  evaluateBrowserEntryGraphArtifact,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import type { Manifest } from 'vite';
import { readdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import { emitSummary, emitMachinePayload } from './checker-io.ts';
import { spawnCommand } from '../lib/node-command.ts';

/**
 * ONE gzip measurement rule for the Site's build-output byte figures
 * (audit S5-M03).
 *
 * The documented figure command is `gzip -9 -c "$file"` (the command recorded
 * with the figures in `www/app/data/home-measurements.ts` and the architecture
 * table). Passing the FILE (not stdin) writes the original filename into the
 * gzip header, so a document's figure and an in-process
 * `node:zlib.gzipSync(bytes, { level: 9 })` byte count of the same content are
 * NOT the same number: the zlib count has no filename header. Both are real
 * measurements; they are different measurements. Every Site checker that
 * compares or reports the documented figures must go through this module.
 * A checker that needs a different measurement must document its rule.
 */

/**
 * gzip byte count of one file exactly as the documented command measures it:
 * `gzip -9 -c <file>` (filename in the header). Throws when the gzip launcher
 * fails; a failed measurement is never reported as 0 bytes.
 */
export async function gzip9FileBytes(file: string): Promise<number> {
  const result = await spawnCommand('gzip', {
    args: [...DOC_FIGURE_GZIP_ARGS, file],
    stdin: 'null',
    stdout: 'piped',
    stderr: 'null',
  });
  if (result.code !== 0) {
    throw new Error(`gzip ${DOC_FIGURE_GZIP_ARGS.join(' ')} failed for ${file}`);
  }
  return result.stdout.length;
}

/**
 * Doc-figures gate: the Measured-output numbers in architecture/architecture.md/.zh.md
 * must equal a fresh measurement of www/dist.
 *
 * Both sides derive — figure expectations come from regexing the two doc
 * files (never a hand list here), actuals from dist (html count, sitemap
 * locs, manifests, pagefind entry, chunk raw+gzip bytes, per-route
 * payloads, total byte sum). A route payload is the eager download closure:
 * the route's manifest chunk set plus the entry, closed over the static-import
 * edges the client build records in dist/client/.vite/manifest.json — so shared
 * chunks that ride along on every page are counted no matter which chunk
 * file hosts them. Byte-size totals from `du` are deliberately NOT gated:
 * platform du accounting differs between macOS and Linux runners. The total row
 * IS gated — as the plain byte sum the doc declares (`find www/dist -type f
 * -exec wc -c {} +`), with the same ±1% cross-runner band the summed payload
 * rows carry, because that row drifted unnoticed for exactly as long as it had
 * no command attached to it.
 *
 * Run the same task with --report to measure the current dist's HTML and
 * assets without comparing them to the documentation.
 */

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(repoRoot, 'www/dist');
export const measuredPages = [
  'www/content/docs/architecture/architecture.md',
  'www/content/docs/architecture/architecture.zh.md',
];

async function scanDistFiles(directory: string) {
  const files = new Map<string, { absolute: string; bytes: number }>();
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const absolute = join(entry.parentPath, entry.name);
    files.set(relative(directory, absolute).split(sep).join('/'), {
      absolute,
      bytes: (await stat(absolute)).size,
    });
  }
  return files;
}

function isIslandManifest(path: string): boolean {
  return path.startsWith('island-manifests/') && path.endsWith('.json');
}

function median(values: number[]): number {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/**
 * Count linked stylesheets once per page and direct local media files once
 * per page and once across the site. CSS imports, srcset and browser request
 * timing are outside this measurement. The median retains the historic
 * exclusion of the English reference index only.
 */
export async function collectDocFigureReport(directory: string) {
  const files = await scanDistFiles(directory);
  const stylesGzip = new Map<string, number>();
  const allMedia = new Set<string>();
  const pages = [];
  for (const path of [...files.keys()].filter((path) => path.endsWith('.html')).sort()) {
    const page = files.get(path)!;
    const pageUrl = new URL(path, SITE_ORIGIN);
    const localPath = (value?: string): string | undefined => {
      const url = value ? URL.parse(value, pageUrl) : null;
      return url?.origin === SITE_ORIGIN ? url.pathname.slice(1) : undefined;
    };
    const sheets = new Set<string>();
    const media = new Set<string>();
    for (const tag of findTags(await readFile(page.absolute, 'utf8'))) {
      if (tag.name === 'link') {
        const rel = attributeValue(tag, 'rel')?.toLowerCase().split(/\s+/);
        const sheet = rel?.includes('stylesheet') && localPath(attributeValue(tag, 'href'));
        if (sheet) sheets.add(sheet);
      }
      if (['img', 'source', 'video', 'audio'].includes(tag.name)) {
        const source = localPath(attributeValue(tag, 'src'));
        if (source && files.has(source)) media.add(source);
      }
      if (tag.name === 'video') {
        const poster = localPath(attributeValue(tag, 'poster'));
        if (poster && files.has(poster)) media.add(poster);
      }
    }
    let linkedStylesheetGzipBytes = 0;
    for (const sheet of sheets) {
      const file = files.get(sheet);
      if (!file) throw new Error(`Missing linked stylesheet ${sheet} in ${path}`);
      if (!stylesGzip.has(sheet)) stylesGzip.set(sheet, await gzip9FileBytes(file.absolute));
      linkedStylesheetGzipBytes += stylesGzip.get(sheet)!;
    }
    for (const asset of media) allMedia.add(asset);
    pages.push({
      path,
      route: routeFromRelativePath(path),
      htmlGzipBytes: await gzip9FileBytes(page.absolute),
      linkedStylesheetGzipBytes,
      referencedLocalMediaRawBytes: [...media].reduce(
        (sum, asset) => sum + files.get(asset)!.bytes,
        0,
      ),
    });
  }
  const contentPages = pages.filter(({ path }) => path !== 'reference/index.html');
  const largest = pages.toSorted((a, b) => b.htmlGzipBytes - a.htmlGzipBytes)[0];
  let fontsRawBytes = 0;
  let islandManifestRawBytes = 0;
  for (const [path, { bytes }] of files) {
    if (/\.(?:woff2?|ttf|otf)$/iu.test(path)) fontsRawBytes += bytes;
    if (isIslandManifest(path)) islandManifestRawBytes += bytes;
  }
  return {
    pages,
    medianExcludingReference: {
      htmlGzipBytes: median(contentPages.map((page) => page.htmlGzipBytes)),
      linkedStylesheetGzipBytes: median(contentPages.map((page) => page.linkedStylesheetGzipBytes)),
    },
    largestHtml: largest ? { route: largest.route, bytes: largest.htmlGzipBytes } : null,
    fontsRawBytes,
    referencedLocalMediaRawBytes: [...allMedia].reduce(
      (sum, asset) => sum + files.get(asset)!.bytes,
      0,
    ),
    islandManifestRawBytes,
  };
}

/**
 * Measure the built tree and compare it with the documented figures. Returns
 * the failure list (empty = pass). A unit, not a module side effect: importing
 * this file measures nothing (audit S5-10 — the checker used to own a
 * module-level `failures` array and execute the whole scan at import time).
 */
export async function checkDocFigures(): Promise<string[]> {
  const failures: string[] = [];
  function check(name: string, expected: number, actual: number, tolerance = 0): void {
    // gzip rows carry a ±3% tolerance because the COMPRESSED PAYLOAD can differ
    // across runner images for the same source (2026-09-20: identical tree
    // recorded at 78176, measured 78243 and 78412 on two CI runners); the gzip
    // header itself is a fixed length under the one measurement rule
    // ( `gzip -9 -c <file>`). Raw chunk bytes have the
    // same cross-runner variance, so chunk-raw rows carry the ±1% tolerance the
    // summed payload rows below already use. Content changes still move the
    // exact html-count, locs, and manifest rows. Retirement condition: when the
    // island build is deterministic across runner images again, restore the
    // exact compare.
    const ok =
      tolerance > 0
        ? Math.abs(expected - actual) <= Math.ceil(expected * tolerance)
        : expected === actual;
    if (!ok) failures.push(`${name}: doc says ${expected}, dist measures ${actual}`);
  }

  const distFiles = await scanDistFiles(dist);
  const distHtml = [...distFiles.keys()].filter((path) => path.endsWith('.html'));
  // The doc's total row is the byte sum of every regular file under www/dist
  // (hidden build metadata such as .openelement/ssg-pages.json included), stated
  // in the doc as a `find … -exec wc -c` command. `du` accounting is deliberately
  // not used: it differs between macOS and Linux runners, while the byte sum of
  // an identical tree does not.
  let distTotalBytes = 0;
  for (const { bytes } of distFiles.values()) distTotalBytes += bytes;
  const sitemap = await readFile(join(dist, 'sitemap.xml'), 'utf8');
  const sitemapLocs = (sitemap.match(/<loc>/g) ?? []).length;
  const manifestPaths = [...distFiles.keys()].filter(isIslandManifest);
  const manifests = await Promise.all(
    manifestPaths.map(async (path) => JSON.parse(await readFile(join(dist, path), 'utf8'))),
  );
  const tagCounts = new Map<string, number>();
  let manifestEntries = 0;
  for (const manifest of manifests) {
    for (const island of manifest.islands as Array<{ tagName: string }>) {
      tagCounts.set(island.tagName, (tagCounts.get(island.tagName) ?? 0) + 1);
      manifestEntries++;
    }
  }
  const entryJson = JSON.parse(await readFile(join(dist, 'pagefind/pagefind-entry.json'), 'utf8'));
  const fragmentFiles = [...distFiles.keys()].filter((path) =>
    path.startsWith('pagefind/fragment/'),
  );

  const chunkSize = new Map<string, { raw: number; gzip: number }>();
  for (const [rel, { absolute, bytes }] of distFiles) {
    const match = /^client\/islands\/(.+)$/.exec(rel);
    if (match?.[0].endsWith('.js')) {
      chunkSize.set(match[1]!, {
        raw: bytes,
        gzip: await gzip9FileBytes(absolute),
      });
    }
  }

  const graph: BrowserEntryGraphArtifact = JSON.parse(
    await readFile(join(dist, 'client', BROWSER_ENTRY_GRAPH_ARTIFACT_FILE), 'utf8'),
  );
  const graphEvaluation = evaluateBrowserEntryGraphArtifact(graph);
  if (graph.status !== 'complete' || graphEvaluation.verdict === 'UNPROVEN') {
    throw new Error(`Cannot measure emitted Element-bearing files: ${graphEvaluation.detail}`);
  }
  const elementPrefix = `${graph.element.packageRoot}/`;
  const elementChunks = graph.chunks.filter(({ modules }) =>
    modules.some(({ id, renderedLength }) => renderedLength > 0 && id.startsWith(elementPrefix)),
  );
  const elementBytes = { raw: 0, gzip: 0 };
  for (const { file } of elementChunks) {
    const asset = distFiles.get(`client/${file}`);
    if (!asset) throw new Error(`Missing emitted Element-bearing file: ${file}`);
    elementBytes.raw += asset.bytes;
    elementBytes.gzip += await gzip9FileBytes(asset.absolute);
  }

  function chunkStem(docName: string): string {
    if (docName === 'client') return graph.entry.chunkFile.slice('islands/'.length);
    // Doc names are either the full filename or the emitted
    // chunk stem without its content hash (`island-open-layout`).
    const hits = [...chunkSize.keys()].filter(
      (file) =>
        file === docName ||
        (!docName.endsWith('.js') && file.startsWith(`${docName}-`) && file.endsWith('.js')),
    );
    if (hits.length !== 1) {
      failures.push(`chunk ${docName}: want exactly one dist file, found ${hits.length}`);
    }
    return hits[0] ?? docName;
  }

  const counterSizes = chunkSize.get(chunkStem(HOME_COUNTER_FIGURE.chunk));
  if (counterSizes) {
    check(
      'shared home/architecture counter raw',
      HOME_COUNTER_FIGURE.rawBytes,
      counterSizes.raw,
      0.01,
    );
    check(
      'shared home/architecture counter gzip',
      HOME_COUNTER_FIGURE.gzipBytes,
      counterSizes.gzip,
      0.03,
    );
  }

  const eagerImports = clientImportGraph(
    JSON.parse(await readFile(join(dist, 'client/.vite/manifest.json'), 'utf8')) as Manifest,
  );

  function routePayload(route: string): { bytes: number; chunks: number } {
    const manifest = manifests.find((item) => item.route === route);
    if (!manifest) {
      failures.push(`no island manifest for route ${route}`);
      return { bytes: -1, chunks: -1 };
    }
    const urls = payloadClosure(eagerImports, [
      ...(manifest.islands as Array<{ chunkUrl: string }>).map((island) => island.chunkUrl),
      `/client/${graph.entry.chunkFile}`,
    ]);
    let bytes = 0;
    for (const url of urls) {
      const asset = distFiles.get(url.replace(/^\//, ''));
      if (!asset) {
        failures.push(`chunk file missing for ${url}`);
        continue;
      }
      bytes += asset.bytes;
    }
    return { bytes, chunks: urls.size };
  }

  for (const short of measuredPages) {
    const text = await readFile(join(repoRoot, short), 'utf8');
    const scope = `${short}: `;
    const counterPrefix = `| \`${HOME_COUNTER_FIGURE.chunk}\` |`;
    const counterRows = text.split('\n').filter((line) => line.startsWith(counterPrefix));
    if (
      counterRows.length !== 1 ||
      counterRows[0] !== `${counterPrefix} {{HOME_COUNTER_RAW}} | {{HOME_COUNTER_GZIP}} |`
    ) {
      failures.push(`${scope}expected one counter row using the shared home counter figures`);
    }
    const zh = short.endsWith('.zh.md');
    const num = (pattern: RegExp): number => {
      const match = pattern.exec(text);
      if (!match) {
        failures.push(`figure missing in doc ${short}: ${pattern}`);
        return -1;
      }
      return Number(match[1].replaceAll(',', ''));
    };
    check(
      scope + 'html files',
      num(zh ? /\|\s*预渲染文档\s*\|\s*(\d+)/ : /\|\s*Pre-rendered documents\s*\|\s*(\d+)/),
      distHtml.length,
    );
    check(
      scope + 'sitemap locs',
      num(
        zh ? /\|\s*`sitemap\.xml` URL 数\s*\|\s*(\d+)/ : /\|\s*URLs in `sitemap\.xml`\s*\|\s*(\d+)/,
      ),
      sitemapLocs,
    );
    check(
      scope + 'manifests',
      num(zh ? /\|\s*island manifest\s*\|\s*(\d+)/ : /\|\s*Island manifests\s*\|\s*(\d+)/),
      manifestPaths.length,
    );
    check(
      scope + 'per-locale pages',
      num(zh ? /每个语言 (\d+) 页/ : /(\d+) pages per locale/),
      entryJson.languages.en.page_count,
    );
    check(
      scope + 'fragments',
      num(zh ? /，(\d+) 个 fragment/ : /, (\d+) fragments/),
      fragmentFiles.length,
    );
    const pair = zh
      ? /(\d+) 个 island 标签、(\d+) 条记录/.exec(text)
      : /(\d+) island tags in (\d+) entries/.exec(text);
    if (!pair) failures.push(`tag/entry figure missing in doc ${short}`);
    else {
      check(scope + 'island tags', Number(pair[1]), tagCounts.size);
      check(scope + 'manifest entries', Number(pair[2]), manifestEntries);
    }
    // Total static output: the byte sum of every regular file under www/dist —
    // the口径 the doc row declares, measured with
    // `find www/dist -type f -exec wc -c {} + | tail -1`. It used to be an ungated
    // "byte sum" with no stated rule, and it silently drifted: the alpha.15
    // re-baseline recorded 13,561,543 B while a clean build of the same commit
    // measures 13,563,411 B, and an independent run read 13,562,524 B — three
    // numbers, no reproducible command, no gate. The row now carries the same
    // ±1% cross-runner band the summed payload rows use (chunk bytes vary across
    // runner images, and those bytes are inside this total), which still catches
    // the class of drift that produced the three numbers.
    check(
      scope + 'total static output',
      num(
        zh
          ? /\|\s*静态产物总量\s*\|\s*[\d.]+ MiB（([\d,]+) B）/u
          : /\|\s*Total static output\s*\|\s*[\d.]+ MiB \(([\d,]+) B\)/u,
      ),
      distTotalBytes,
      0.01,
    );
    const railOrder = [...text.matchAll(/open-page-rail[`\s]+(?:on|出现在)\s*(\d+)/g)].map((m) =>
      Number(m[1]),
    );
    const codeOrder = [...text.matchAll(/open-code-block[`\s]+(?:on|出现在)\s*(\d+)/g)].map((m) =>
      Number(m[1]),
    );
    if (railOrder.length > 0) {
      check(scope + 'rail pages', railOrder[0], tagCounts.get('open-page-rail') ?? -2);
    }
    if (codeOrder.length > 0) {
      check(scope + 'code-block pages', codeOrder[0], tagCounts.get('open-code-block') ?? -2);
    }
    const elementRow = zh
      ? /\|\s*包含 Element 模块的 JavaScript（(\d+) 个文件）\s*\|\s*([\d,]+)\s*\|\s*([\d,]+)\s*\|/u.exec(
          text,
        )
      : /\|\s*Element-bearing JavaScript \((\d+) files\)\s*\|\s*([\d,]+)\s*\|\s*([\d,]+)\s*\|/.exec(
          text,
        );
    if (elementRow) {
      check(
        scope + 'Element-bearing JavaScript files',
        Number(elementRow[1]),
        elementChunks.length,
      );
      check(
        scope + 'Element-bearing JavaScript raw',
        Number(elementRow[2].replaceAll(',', '')),
        elementBytes.raw,
        0.01,
      );
      check(
        scope + 'Element-bearing JavaScript gzip',
        Number(elementRow[3].replaceAll(',', '')),
        elementBytes.gzip,
        0.03,
      );
    } else {
      failures.push(`${scope}Element-bearing JavaScript figure missing`);
    }
    for (const row of text.matchAll(
      /\|\s*`([^`(|]+?)`(?:\([^)]*\))?\s*\|\s*([\d,]+)\s*\|\s*([\d,]+)\s*\|/g,
    )) {
      const name = row[1].trim();
      if (!/^(client$|element-runtime|island-|open-)/.test(name)) continue;
      const sizes = chunkSize.get(chunkStem(name));
      if (!sizes) continue;
      check(scope + `chunk ${name} raw`, Number(row[2].replaceAll(',', '')), sizes.raw, 0.01);
      check(scope + `chunk ${name} gzip`, Number(row[3].replaceAll(',', '')), sizes.gzip, 0.03);
    }
    for (const row of text.matchAll(/\|\s*`([^`]+)`\s*\|\s*([\d,]+) B\s*\|\s*(\d+)\s*\|/g)) {
      const payload = routePayload(row[1]);
      check(scope + `payload ${row[1]}`, Number(row[2].replaceAll(',', '')), payload.bytes, 0.01);
      check(scope + `chunks ${row[1]}`, Number(row[3]), payload.chunks);
    }
  }

  return failures;
}

if (import.meta.main) {
  if (process.argv.includes('--report')) {
    emitMachinePayload(JSON.stringify(await collectDocFigureReport(dist), null, 2) + '\n');
  } else {
    const failures = await checkDocFigures();
    if (failures.length > 0) {
      console.error('doc figures check failed:');
      for (const failure of failures) console.error(`- ${failure}`);
      process.exit(1);
    }
    emitSummary('doc figures check passed.');
  }
}
