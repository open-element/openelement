/**
 * Pure metrics types + HTML formatters shared by the build measurement helper
 * and the home routes. No Node imports: the SSR bundle can import this module.
 */
export interface IslandMetric {
  readonly tag: string;
  readonly chunkUrl: string;
  readonly chunkFile: string;
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly closureFiles: readonly string[];
  readonly closureRawBytes: number;
  readonly closureGzipBytes: number;
  readonly strategy: string;
}

export interface LaneMetric {
  readonly tag: string;
  readonly chunkFile: string;
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly closureFiles: readonly string[];
  readonly closureRawBytes: number;
  readonly closureGzipBytes: number;
  readonly strategy: string;
}

export interface HeroSnippet {
  readonly hostHtml: string;
  readonly dsdHtml: string;
}

/** Build-time Shiki HTML for the homepage's highlighted code excerpts. */
export interface HeroHighlight {
  readonly hostHtml: string;
  readonly dsdHtml: string;
}

export interface SiteHighlights {
  readonly en: HeroHighlight;
  readonly zh: HeroHighlight;
  readonly heroSource: string;
  readonly interopCode: string;
}

export interface HomepageMeasurement {
  readonly javascriptBytes: number;
  readonly gzipBytes: number;
}

/**
 * The homepage JavaScript actually downloaded on load: the initial module
 * graph (scripts + module preloads + static imports, measured by the build
 * ledger) plus the chunks of islands whose hydration strategy is `load`.
 * Islands with a `visible` strategy are not part of this number.
 */
export interface HomepageJsMetric {
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly initialRawBytes: number;
  readonly initialGzipBytes: number;
  readonly eagerIslandRawBytes: number;
  readonly eagerIslandGzipBytes: number;
}

export interface SiteMetrics {
  readonly homepage: { readonly pages: number } & HomepageMeasurement;
  readonly homepageZh: HomepageMeasurement;
  readonly homepageJs: HomepageJsMetric;
  readonly homepageZhJs: HomepageJsMetric;
  readonly islands: readonly IslandMetric[];
  readonly lanes: { readonly element: LaneMetric; readonly lit: LaneMetric };
  readonly hero: { readonly en: HeroSnippet; readonly zh: HeroSnippet };
  readonly highlights: SiteHighlights;
}

export const EMPTY_HERO: HeroSnippet = { hostHtml: '', dsdHtml: '' };

export const EMPTY_HERO_HIGHLIGHT: HeroHighlight = { hostHtml: '', dsdHtml: '' };

export const EMPTY_SITE_HIGHLIGHTS: SiteHighlights = {
  en: EMPTY_HERO_HIGHLIGHT,
  zh: EMPTY_HERO_HIGHLIGHT,
  heroSource: '',
  interopCode: '',
};

export const EMPTY_LANE: LaneMetric = {
  tag: '',
  chunkFile: '',
  rawBytes: 0,
  gzipBytes: 0,
  closureFiles: [],
  closureRawBytes: 0,
  closureGzipBytes: 0,
  strategy: '',
};

export const EMPTY_SITE_METRICS: SiteMetrics = {
  homepage: { pages: 0, javascriptBytes: 0, gzipBytes: 0 },
  homepageZh: { javascriptBytes: 0, gzipBytes: 0 },
  homepageJs: {
    rawBytes: 0,
    gzipBytes: 0,
    initialRawBytes: 0,
    initialGzipBytes: 0,
    eagerIslandRawBytes: 0,
    eagerIslandGzipBytes: 0,
  },
  homepageZhJs: {
    rawBytes: 0,
    gzipBytes: 0,
    initialRawBytes: 0,
    initialGzipBytes: 0,
    eagerIslandRawBytes: 0,
    eagerIslandGzipBytes: 0,
  },
  islands: [],
  lanes: { element: EMPTY_LANE, lit: EMPTY_LANE },
  hero: { en: EMPTY_HERO, zh: EMPTY_HERO },
  highlights: EMPTY_SITE_HIGHLIGHTS,
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Turn a Shiki `<pre><code>…</code></pre>` render into the inner code body that
 * the homepage wraps in its own accessible `<pre><code>` shell. When no
 * build-time highlight was persisted (a clean dev seed), fall back to escaped
 * source text so the page still renders readable code.
 */
export function highlightedCodeBody(highlighted: string, fallback: string): string {
  if (!highlighted) return escapeHtml(fallback);
  const match = /^<pre\b[^>]*><code\b[^>]*>([\s\S]*)<\/code><\/pre>$/.exec(highlighted);
  return match ? match[1]! : highlighted;
}

function formatCount(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatBytes(value: number): string {
  return formatCount(value) + ' B';
}

export function formatKb(value: number): string {
  return (value / 1000).toFixed(1) + ' kB';
}

function barPercent(value: number, max: number): string {
  if (max <= 0) return '0';
  return String(Math.max(4, Math.round((value / max) * 100)));
}

export function renderIslandJsHtml(metrics: SiteMetrics, lang: string): string {
  const zh = lang.startsWith('zh');
  const page = zh ? metrics.homepageZh : metrics.homepage;
  const rows = metrics.islands
    .map(
      (island) =>
        '<div class="flex items-baseline justify-between gap-4 border-b border-dashed border-border py-2 text-[13px] last:border-b-0" data-island="' +
        escapeHtml(island.tag) +
        '" data-chunk-bytes="' +
        island.rawBytes +
        '" data-chunk-gzip="' +
        island.gzipBytes +
        '" data-closure-bytes="' +
        island.closureRawBytes +
        '" data-closure-gzip="' +
        island.closureGzipBytes +
        '">' +
        '<code class="font-mono text-[11px] leading-relaxed text-muted-foreground">' +
        escapeHtml(island.tag) +
        '<br />' +
        escapeHtml(island.chunkFile) +
        '</code>' +
        '<span class="font-semibold whitespace-nowrap tabular-nums" title="' +
        escapeHtml(island.strategy) +
        '">' +
        formatBytes(island.rawBytes) +
        ' raw<br />' +
        formatBytes(island.gzipBytes) +
        ' gzip</span></div>',
    )
    .join('');
  const empty = zh ? '构建尚未测量到岛 chunk。' : 'No island chunk was measured yet.';
  return (
    '<div class="grid gap-1" data-island-js>' +
    '<p class="text-xs text-muted-foreground">' +
    (zh
      ? '以下数字来自同一次生产构建的 client chunk 文件，按 gzip -9 实测。首页初始脚本：'
      : 'Measured from the client chunks of this production build (gzip -9). Homepage initial scripts: ') +
    '<strong>' +
    formatBytes(page.javascriptBytes) +
    '</strong> (' +
    formatBytes(page.gzipBytes) +
    ' gzip)</p>' +
    (rows || '<p class="text-xs text-muted-foreground">' + empty + '</p>') +
    '</div>'
  );
}

export function renderLaneCostHtml(metrics: SiteMetrics, lang: string): string {
  const zh = lang.startsWith('zh');
  const element = metrics.lanes.element;
  const lit = metrics.lanes.lit;
  const max = Math.max(element.closureGzipBytes, lit.closureGzipBytes, 1);
  const row = (lane: LaneMetric, kind: 'element' | 'lit', title: string, sub: string): string =>
    '<div class="grid gap-1 text-xs" data-lane="' +
    kind +
    '" data-closure-bytes="' +
    lane.closureRawBytes +
    '" data-closure-gzip="' +
    lane.closureGzipBytes +
    '">' +
    '<div class="flex items-baseline justify-between gap-2"><span>' +
    escapeHtml(title) +
    ' <span class="text-muted-foreground">' +
    escapeHtml(sub) +
    '</span></span><span class="font-semibold whitespace-nowrap tabular-nums">' +
    formatBytes(lane.closureRawBytes) +
    ' raw · ' +
    formatBytes(lane.closureGzipBytes) +
    ' gzip</span></div>' +
    '<svg class="block h-1.5 w-full overflow-hidden rounded-full bg-muted ' +
    (kind === 'lit' ? 'text-muted-foreground' : 'text-foreground') +
    '" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">' +
    '<rect width="' +
    barPercent(lane.closureGzipBytes, max) +
    '" height="6" rx="3" fill="currentColor"></rect></svg></div>';
  return (
    '<div class="mt-3 grid gap-2" data-lane-cost data-element-bytes="' +
    element.closureRawBytes +
    '" data-element-gzip="' +
    element.closureGzipBytes +
    '" data-lit-bytes="' +
    lit.closureRawBytes +
    '" data-lit-gzip="' +
    lit.closureGzipBytes +
    '">' +
    row(
      element,
      'element',
      zh ? '左轨 · oe element' : 'Left lane · oe element',
      zh ? '（按需 chunk 闭包）' : '(on-demand chunk closure)',
    ) +
    row(
      lit,
      'lit',
      zh ? '右轨 · Lit Adapter' : 'Right lane · Lit Adapter',
      zh ? '（按需 chunk 闭包）' : '(on-demand chunk closure)',
    ) +
    '<p class="text-xs leading-relaxed text-muted-foreground italic">' +
    (zh
      ? 'Lit Adapter 默认不启用：没有 Lit 岛的页面加载 0 字节。'
      : 'Lit Adapter is opt-in: 0 bytes on pages without Lit islands.') +
    '</p>' +
    '</div>'
  );
}

export function renderSnapshotHtml(metrics: SiteMetrics, lang: string, hero: HeroSnippet): string {
  const zh = lang.startsWith('zh');
  const page = zh ? metrics.homepageZh : metrics.homepage;
  const highlights = (zh ? metrics.highlights?.zh : metrics.highlights?.en) ?? EMPTY_HERO_HIGHLIGHT;
  const code = highlightedCodeBody(highlights.hostHtml, hero.hostHtml);
  return (
    '<div class="grid gap-3" data-nojs-snapshot>' +
    '<div class="flex items-center justify-between gap-2"><span class="oe-snapshot-note badge h-auto rounded-full border border-dashed border-border px-2 py-0.5 text-[11px] font-normal text-muted-foreground" data-variant="outline">' +
    (zh ? 'No-JS 快照' : 'No-JS snapshot') +
    '</span><span class="text-xs text-muted-foreground">' +
    (zh ? '静态 HTML · 不请求岛 JavaScript' : 'Static HTML · no island JavaScript') +
    '</span></div>' +
    '<p class="text-sm text-muted-foreground leading-relaxed">' +
    (zh
      ? '禁用 JavaScript 时，左侧实时岛仍由 DSD 完整绘制，宿主结构与下面的真实输出一致；页面不下载任何 island chunk。'
      : 'With JavaScript disabled the live island on the left is still fully painted by DSD, its host structure matches the real output below, and no island chunk is downloaded.') +
    '</p>' +
    '<pre class="oe-code shiki css-variables max-h-64 overflow-auto rounded-lg border border-border bg-[var(--site-code)] p-3 font-mono text-xs leading-relaxed whitespace-pre text-[var(--site-code-foreground)]" tabindex="0" role="region" aria-label="' +
    (zh ? '无 JS 快照：SSR 宿主标签' : 'No-JS snapshot: SSR host markup') +
    '"><code>' +
    code +
    '</code></pre>' +
    '<div class="flex items-baseline justify-between gap-4 border-b border-dashed border-border py-2 text-[13px]"><span class="text-muted-foreground">' +
    (zh ? '首页初始脚本（同版账本）' : 'Homepage initial scripts (same ledgers)') +
    '</span><span class="font-semibold whitespace-nowrap tabular-nums">' +
    formatBytes(page.javascriptBytes) +
    ' · ' +
    formatBytes(page.gzipBytes) +
    ' gzip</span></div>' +
    '<p class="text-xs text-muted-foreground">' +
    (zh
      ? '切换标签后，上方视图展示同一份构建的真实宿主结构、DSD 模板与 chunk 体积。'
      : 'The tabs above show the same build’s real host structure, DSD template and chunk sizes.') +
    '</p></div>'
  );
}

/** The exact ≤10-line interop snippet shown in the Native Interop proof. */
export const INTEROP_CODE = [
  '// app/quote-context.ts — typed WCCG token, no mutable module default',
  "export const QuoteContext = createContext<WritableSignal<number> | undefined>(Symbol('quote'), undefined);",
  '// ancestor scope — one Signal per subtree; sibling scopes stay isolated',
  'const quantity = signal(3);',
  'onConnect((env) => attachContextProvider(env.host, QuoteContext, quantity));',
  '// Lit lane — zero-dependency ReactiveController subscribes + requestUpdate()',
  'this.quote = new LitContextController(this, QuoteContext);',
  '// both lanes read/write the same Signal<number>; no document event bus',
].join('\n');
