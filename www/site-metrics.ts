/**
 * Build-time measurement of the homepage's real artifacts.
 *
 * Runs in the `site-ledger` adapter after SSG/client output are on disk and
 * records: the adjudicated ledger's homepage numbers, each island's emitted
 * chunk and static import closure bytes, the two lane closures, and the real
 * host / DSD markup extracted from the emitted pages. The second build renders
 * these values; `build.mjs` asserts the two passes agree.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { BuildLedger } from '@openelement/router/vite';
import {
  EMPTY_LANE,
  EMPTY_SITE_METRICS,
  EMPTY_SITE_HIGHLIGHTS,
  INTEROP_CODE,
  type HeroSnippet,
  type HomepageJsMetric,
  type IslandMetric,
  type LaneMetric,
  type SiteMetrics,
} from './site-metrics-format.ts';
import { highlightSiteCode, readHeroSource } from './site-highlight.ts';

interface ViteManifestEntry {
  readonly file?: string;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly src?: string;
}

interface IslandManifestEntry {
  readonly tagName: string;
  readonly chunkUrl: string;
  readonly strategy: string;
}

interface PageManifest {
  readonly route: string;
  readonly islands: readonly IslandManifestEntry[];
}

const EMPTY_HERO: HeroSnippet = { hostHtml: '', dsdHtml: '' };

function extractHero(html: string): HeroSnippet {
  const hostHtml = /<oe-hero-island\b[^>]*>/.exec(html)?.[0] ?? '';
  let dsdHtml = '';
  const start = html.indexOf('<template shadowrootmode="open">');
  if (start !== -1) {
    const end = html.indexOf('</template>', start);
    if (end !== -1) dsdHtml = html.slice(start, end + '</template>'.length);
  }
  return { hostHtml, dsdHtml };
}

/** Re-read the hero host/DSD snippets after the site post-pass rewrites HTML. */
export async function refreshHeroMetrics(outDir: string): Promise<void> {
  const file = join(outDir, 'oe-site-metrics.json');
  let metrics: SiteMetrics;
  try {
    metrics = JSON.parse(await readFile(file, 'utf8')) as SiteMetrics;
  } catch {
    return;
  }
  const enHtml = (await readOptional(join(outDir, 'index.html'))) ?? '';
  const zhHtml = (await readOptional(join(outDir, 'zh/index.html'))) ?? '';
  const hero = {
    en: enHtml ? extractHero(enHtml) : EMPTY_HERO,
    zh: zhHtml ? extractHero(zhHtml) : EMPTY_HERO,
  };
  const highlights = await highlightSiteCode({
    hero,
    heroSource: await readHeroSource(),
    interopCode: INTEROP_CODE,
  });
  const clientDir = join(outDir, 'client');
  const fileCache = new Map<string, { raw: number; gzip: number }>();
  const fileBytes = async (
    relative: string,
  ): Promise<{ raw: number; gzip: number } | undefined> => {
    const cached = fileCache.get(relative);
    if (cached) return cached;
    try {
      const source = await readFile(join(clientDir, relative));
      const measured = { raw: source.byteLength, gzip: gzipSync(source, { level: 9 }).length };
      fileCache.set(relative, measured);
      return measured;
    } catch {
      return undefined;
    }
  };
  const islands: IslandMetric[] = [];
  for (const island of metrics.islands) {
    const chunk = await fileBytes(island.chunkFile);
    if (!chunk) {
      islands.push(island);
      continue;
    }
    let closureRawBytes = 0;
    let closureGzipBytes = 0;
    for (const relative of island.closureFiles) {
      const measured = await fileBytes(relative);
      if (!measured) continue;
      closureRawBytes += measured.raw;
      closureGzipBytes += measured.gzip;
    }
    islands.push({
      ...island,
      rawBytes: chunk.raw,
      gzipBytes: chunk.gzip,
      closureRawBytes,
      closureGzipBytes,
    });
  }
  const laneFor = (tag: string, fallback: LaneMetric): LaneMetric => {
    const island = islands.find((item) => item.tag === tag);
    if (!island) return fallback;
    return {
      tag: island.tag,
      chunkFile: island.chunkFile,
      rawBytes: island.rawBytes,
      gzipBytes: island.gzipBytes,
      closureFiles: island.closureFiles,
      closureRawBytes: island.closureRawBytes,
      closureGzipBytes: island.closureGzipBytes,
      strategy: island.strategy,
    };
  };
  const eager = islands.filter((island) => island.strategy === 'load');
  const eagerIslandRawBytes = eager.reduce((total, island) => total + island.rawBytes, 0);
  const eagerIslandGzipBytes = eager.reduce((total, island) => total + island.gzipBytes, 0);
  const withEager = (value: HomepageJsMetric): HomepageJsMetric => ({
    ...value,
    rawBytes: value.initialRawBytes + eagerIslandRawBytes,
    gzipBytes: value.initialGzipBytes + eagerIslandGzipBytes,
    eagerIslandRawBytes,
    eagerIslandGzipBytes,
  });
  metrics = {
    ...metrics,
    islands,
    lanes: {
      element: laneFor('oe-quote-lane', metrics.lanes.element),
      lit: laneFor('oe-lit-quote', metrics.lanes.lit),
    },
    homepageJs: withEager(metrics.homepageJs),
    homepageZhJs: withEager(metrics.homepageZhJs),
    hero,
    highlights,
  };
  await writeFile(file, JSON.stringify(metrics, null, 2) + '\n');
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

async function readManifests(outDir: string): Promise<PageManifest[]> {
  let files: string[];
  try {
    files = await readdir(join(outDir, 'island-manifests'));
  } catch {
    return [];
  }
  const manifests: PageManifest[] = [];
  for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
    const text = await readOptional(join(outDir, 'island-manifests', file));
    if (!text) continue;
    try {
      manifests.push(JSON.parse(text) as PageManifest);
    } catch {
      // A malformed manifest is reported by the island post-process; metrics
      // simply record no islands for it.
    }
  }
  return manifests;
}

export async function measureSite(
  outDir: string,
  ledger: Pick<BuildLedger, 'pages'> & {
    homepage?: { pages: number; javascriptBytes: number; gzipBytes: number };
  },
): Promise<SiteMetrics> {
  const clientDir = join(outDir, 'client');
  const manifestText = await readOptional(join(clientDir, '.vite/manifest.json'));
  const viteManifest: Record<string, ViteManifestEntry> = manifestText
    ? JSON.parse(manifestText)
    : {};
  const byFile = new Map<string, ViteManifestEntry>();
  for (const entry of Object.values(viteManifest)) {
    if (entry.file) byFile.set(entry.file, entry);
  }
  const resolveImport = (specifier: string): string | undefined => {
    if (byFile.has(specifier)) return specifier;
    const entry = viteManifest[specifier];
    return entry?.file;
  };

  const fileCache = new Map<string, { raw: number; gzip: number }>();
  const fileBytes = async (file: string): Promise<{ raw: number; gzip: number } | undefined> => {
    const cached = fileCache.get(file);
    if (cached) return cached;
    try {
      const source = await readFile(join(clientDir, file));
      const measured = { raw: source.byteLength, gzip: gzipSync(source, { level: 9 }).length };
      fileCache.set(file, measured);
      return measured;
    } catch {
      return undefined;
    }
  };
  const closureOf = (file: string): string[] => {
    const seen = new Set<string>();
    const queue = [file];
    while (queue.length > 0) {
      const current = queue.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      const entry = byFile.get(current);
      for (const dep of entry?.imports ?? []) {
        const target = resolveImport(dep);
        if (target && !seen.has(target)) queue.push(target);
      }
    }
    return [...seen].sort();
  };

  const manifests = await readManifests(outDir);
  const homeManifest = manifests.find((manifest) => manifest.route === '/');
  const islandMetrics: IslandMetric[] = [];
  for (const island of (homeManifest?.islands ?? []).toSorted((a, b) =>
    a.tagName.localeCompare(b.tagName),
  )) {
    const chunkFile = island.chunkUrl.replace(/^\/client\//, '').replace(/^\//, '');
    const bytes = await fileBytes(chunkFile);
    if (!bytes) {
      throw new Error(
        `site-metrics: island ${island.tagName} points at a missing chunk ${chunkFile}`,
      );
    }
    const closureFiles = closureOf(chunkFile);
    let closureRawBytes = 0;
    let closureGzipBytes = 0;
    for (const file of closureFiles) {
      const measured = await fileBytes(file);
      if (!measured) continue;
      closureRawBytes += measured.raw;
      closureGzipBytes += measured.gzip;
    }
    islandMetrics.push({
      tag: island.tagName,
      chunkUrl: island.chunkUrl,
      chunkFile,
      rawBytes: bytes.raw,
      gzipBytes: bytes.gzip,
      closureFiles,
      closureRawBytes,
      closureGzipBytes,
      strategy: island.strategy,
    });
  }

  const laneFor = (tag: string): LaneMetric => {
    const island = islandMetrics.find((item) => item.tag === tag);
    if (!island) return EMPTY_LANE;
    return {
      tag: island.tag,
      chunkFile: island.chunkFile,
      rawBytes: island.rawBytes,
      gzipBytes: island.gzipBytes,
      closureFiles: island.closureFiles,
      closureRawBytes: island.closureRawBytes,
      closureGzipBytes: island.closureGzipBytes,
      strategy: island.strategy,
    };
  };

  const enHtml = (await readOptional(join(outDir, 'index.html'))) ?? '';
  const zhHtml = (await readOptional(join(outDir, 'zh/index.html'))) ?? '';
  const zhPage = ledger.pages.find((page) => page.path === '/zh');
  const home = ledger.homepage ?? {
    pages: ledger.pages.length,
    javascriptBytes: 0,
    gzipBytes: 0,
  };
  // The ledger's homepage number is the initial module graph (scripts +
  // module preloads + their static imports). Islands with the `load`
  // strategy are dynamic imports fetched on load, so they add to what the
  // browser actually downloads; `visible` islands stay out of this number.
  const eager = islandMetrics.filter((island) => island.strategy === 'load');
  const eagerRaw = eager.reduce((total, island) => total + island.rawBytes, 0);
  const eagerGzip = eager.reduce((total, island) => total + island.gzipBytes, 0);
  const homepageJsFor = (initialRaw: number, initialGzip: number): HomepageJsMetric => ({
    rawBytes: initialRaw + eagerRaw,
    gzipBytes: initialGzip + eagerGzip,
    initialRawBytes: initialRaw,
    initialGzipBytes: initialGzip,
    eagerIslandRawBytes: eagerRaw,
    eagerIslandGzipBytes: eagerGzip,
  });

  const hero = {
    en: enHtml ? extractHero(enHtml) : EMPTY_HERO,
    zh: zhHtml ? extractHero(zhHtml) : EMPTY_HERO,
  };
  const highlights = await highlightSiteCode({
    hero,
    heroSource: await readHeroSource(),
    interopCode: INTEROP_CODE,
  });

  return {
    homepage: {
      pages: home.pages,
      javascriptBytes: home.javascriptBytes,
      gzipBytes: home.gzipBytes,
    },
    homepageZh: {
      javascriptBytes: zhPage?.javascriptBytes ?? 0,
      gzipBytes: zhPage?.javascriptGzipBytes ?? 0,
    },
    homepageJs: homepageJsFor(home.javascriptBytes, home.gzipBytes),
    homepageZhJs: homepageJsFor(zhPage?.javascriptBytes ?? 0, zhPage?.javascriptGzipBytes ?? 0),
    islands: islandMetrics,
    lanes: { element: laneFor('oe-quote-lane'), lit: laneFor('oe-lit-quote') },
    hero,
    highlights,
  };
}

/** The generated TS module the home routes import (git-ignored). */
export function ledgerModuleSource(metrics: SiteMetrics): string {
  // A metrics file written by an older build (or the empty seed) may lack
  // fields added since; normalize every section so pass 1 can render with
  // zeros instead of crashing on a missing property.
  const normalized: SiteMetrics = {
    ...EMPTY_SITE_METRICS,
    ...metrics,
    homepage: { ...EMPTY_SITE_METRICS.homepage, ...(metrics.homepage ?? {}) },
    homepageZh: { ...EMPTY_SITE_METRICS.homepageZh, ...(metrics.homepageZh ?? {}) },
    homepageJs: { ...EMPTY_SITE_METRICS.homepageJs, ...(metrics.homepageJs ?? {}) },
    homepageZhJs: { ...EMPTY_SITE_METRICS.homepageZhJs, ...(metrics.homepageZhJs ?? {}) },
    islands: metrics.islands ?? [],
    lanes: metrics.lanes ?? EMPTY_SITE_METRICS.lanes,
    hero: metrics.hero ?? EMPTY_SITE_METRICS.hero,
    highlights: {
      ...EMPTY_SITE_HIGHLIGHTS,
      ...(metrics.highlights ?? {}),
      en: {
        ...EMPTY_SITE_HIGHLIGHTS.en,
        ...(metrics.highlights?.en ?? {}),
      },
      zh: {
        ...EMPTY_SITE_HIGHLIGHTS.zh,
        ...(metrics.highlights?.zh ?? {}),
      },
    },
  };
  const homepageMetrics = {
    pages: normalized.homepage.pages,
    javascriptBytes: normalized.homepage.javascriptBytes,
    gzipBytes: normalized.homepage.gzipBytes,
  };
  return (
    '// generated by www/build.mjs from the real production build — do not edit\n' +
    'import type { SiteMetrics } from "../site-metrics-format.ts";\n' +
    'export const homepageMetrics: { pages: number; javascriptBytes: number; gzipBytes: number } = ' +
    JSON.stringify(homepageMetrics) +
    ';\n' +
    'export const siteMetrics: SiteMetrics = ' +
    JSON.stringify(normalized) +
    ';\n'
  );
}
